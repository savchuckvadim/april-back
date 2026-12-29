import { IBXCompany, IBXContact, IBXDeal, IBXLead } from '@/modules/bitrix';
import { IBXTask } from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import type { ClientTakeover } from '../takeover/client-takeover';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BitrixDateTime } from '@/shared/lib/date';
import { PBXDateTime } from '@lib/portal-lib/pbx-domain/date/pbx-datetime';
import {
    normalizePresentationSurvey,
    PresentationSurveyValues,
    readStoredPresentationSurvey,
    withPresentationSurveySummaries,
} from '../../../shared/presentation-survey';
import { EventSalesFlowDto } from '../../dto/event-sale-flow/event-sales-flow.dto';
import { EnumEventItemResultType } from '../../types/report-types';
import { EnumWorkStatusCode } from '../../types/report-types';
import {
    EventReportEventType,
    GSIRK_DOMAIN,
    normalizeEventReportEventType,
} from '../../types/event-report.event-codes';
import {
    EEventReportEntityType,
    EventReportEntityType,
    IEventReportInitContext,
} from '../init/event-report-init.types';
import { EventTaskChecklistOutcome } from '../task/event-task-checklist.catalog';
import {
    ActingManagerMark,
    actingManagerEmployeeNote,
    actingManagerInlineNote,
    actingManagerNote,
} from '../acting-manager/acting-manager.mark';
import {
    buildClientEventAxis,
    ClientEvent,
    DEFAULT_FIELD_POLICY_SETTINGS,
    DEFAULT_STAGE_RULE_SETTINGS,
    EventFieldPolicySettings,
    EventStageRuleSettings,
    PlannedEventInput,
} from '../entity/field-policy';
import {
    DEFAULT_POST_FAIL_SETTINGS,
    EventPostFailSettings,
} from '../post-fail/post-fail.settings';
import { HISTORY_MARKER_TMC } from '../history/event-history-comment.builder';
import {
    EventReportKpiSigns,
    NO_KPI_SIGNS,
} from '../kpi-list/event-report-kpi-signs';
import { TMC_DEPARTMENT_CODE } from '../../dto/event-sale-flow/department.dto';

/**
 * Стратегия flow по типу владельца события:
 *  - `COMPANY` — полный flow: воронки сделок, задачи, списки (как исторически);
 *  - `DEAL` — владелец — сделка без компании: воронки работают, привязки `D_`;
 *  - `LEAD_ONLY` — чистый лид: сделки НЕ создаются и НЕ двигаются, событие
 *    живёт в полях лида, его стадии и списках с привязкой `L_`.
 */
export const EEventReportFlowStrategy = {
    COMPANY: 'company',
    DEAL: 'deal',
    LEAD_ONLY: 'leadOnly',
} as const;

export type EventReportFlowStrategy =
    (typeof EEventReportFlowStrategy)[keyof typeof EEventReportFlowStrategy];

/**
 * Имя события из СЫРОГО заголовка задачи.
 *
 * Заголовок собираем сами (`buildTitle` в task-flow): «<Тип>  <Имя
 * события>  <Контакт?>», разделитель — двойной пробел. Вторая секция и
 * есть имя, которое ввёл менеджер; секций нет (робот, ручная задача) —
 * имени в заголовке нет вовсе, и выдумывать его нечем.
 */
export function eventNameFromTaskTitle(title: string): string {
    const sections = title
        .split(/\s{2,}/)
        .map(section => section.trim())
        .filter(Boolean);
    return sections.length >= 2 ? sections[1] : '';
}

/**
 * Состояние event-report flow: входной DTO + загруженные сущности + все
 * вычисленные бизнес-флаги.
 *
 * Класс держит ссылки, но не имеет инстанса Bitrix — он передаётся отдельно
 * в каждый flow-сервис. Это соответствует CLAUDE.md (никакого `this.bitrix`).
 */
export class EventReportContext {
    constructor(
        public readonly dto: EventSalesFlowDto,
        public readonly portal: PortalModel,
        public readonly init: IEventReportInitContext,
        public readonly nowDate: Date = new Date(),
    ) {}

    /**
     * Дата/время в таймзоне портала — единая точка форматирования для всего
     * flow. Раньше каждый сервис писал `dayjs(...).tz(portal.getTimezone())
     * .format('DD.MM.YYYY HH:mm:ss')` и дублировал формат поля Bitrix.
     */
    get dateTime(): PBXDateTime {
        return (this.dateTimeVo ??= new PBXDateTime(this.portal));
    }
    private dateTimeVo?: PBXDateTime;

    // === Identity ===
    get domain(): string {
        return this.portal.getPortal().domain;
    }
    get isGsirk(): boolean {
        return this.domain === GSIRK_DOMAIN;
    }
    get entityId(): number {
        return this.init.entityId;
    }
    get entityType(): EventReportEntityType {
        return this.init.entityType;
    }
    get strategy(): EventReportFlowStrategy {
        if (this.entityType === EEventReportEntityType.COMPANY) {
            return EEventReportFlowStrategy.COMPANY;
        }
        if (this.entityType === EEventReportEntityType.DEAL) {
            return EEventReportFlowStrategy.DEAL;
        }
        return EEventReportFlowStrategy.LEAD_ONLY;
    }

    // === Resolved entities (короткие алиасы для flow-сервисов) ===
    get company(): IBXCompany | null {
        return this.init.company;
    }
    get lead(): IBXLead | null {
        return this.init.lead;
    }
    get ownerDeal(): IBXDeal | null {
        return this.init.ownerDeal;
    }
    get ownerDealContactIds(): readonly number[] {
        return this.init.ownerDealContactIds ?? [];
    }
    get currentBaseDeal(): IBXDeal | null {
        return this.init.currentBaseDeal;
    }
    /** Основная сделка — закрытая в отказ сделка запуска, возвращённая в работу. */
    get reopenedBaseDeal(): boolean {
        return Boolean(this.init.reopenedBaseDeal);
    }
    /** Сделка запуска «ОП Основная» закрыта, работа идёт в другой сделке. */
    get closedLaunchBaseDeal(): IBXDeal | null {
        return this.init.closedLaunchBaseDeal ?? null;
    }
    /** Своей основной нет, открыта чужая — отчёт заведёт свою (перехват). */
    get foreignBaseDeal(): IBXDeal | null {
        return this.init.foreignBaseDeal ?? null;
    }
    /** Перехват клиента (боты обзвона / вся работа): что забрано и что закрыть. */
    get takeover(): ClientTakeover | null {
        return this.init.takeover ?? null;
    }
    get currentXoDeal(): IBXDeal | null {
        return this.init.currentXoDeal;
    }
    get currentPresDeal(): IBXDeal | null {
        return this.init.currentPresDeal;
    }
    get currentTmcDeal(): IBXDeal | null {
        return this.init.currentTmcDeal;
    }
    get currentTmcFromPresentation(): IBXDeal | null {
        return this.init.currentTmcFromPresentation;
    }
    /** Открытая ТМЦ-сделка компании у ответственного — база ТМЦ-отчёта. */
    get companyTmcDeal(): IBXDeal | null {
        return this.init.companyTmcDeal ?? null;
    }

    // === Режим «Менеджер ТМЦ» ===
    /** Отчёт из режима ТМЦ — его ведёт свой поток (event-report-tmc). */
    get isTmcMode(): boolean {
        return this.dto.departament?.mode?.code === TMC_DEPARTMENT_CODE;
    }
    /** Пометка подразделения перед записью истории: «ТМЦ …», как в легаси. */
    get historyMarker(): string | null {
        return this.isTmcMode ? HISTORY_MARKER_TMC : null;
    }
    /** ТМЦ-менеджер, подавший заявку на презентацию (ручка согласования); 0 — нет. */
    get planTmcUserId(): number {
        return Number(this.dto.plan?.tmc?.ID ?? 0);
    }
    get currentTask(): IBXTask | null {
        return this.init.currentTask;
    }
    get reportContact(): IBXContact | null {
        return this.init.reportContact;
    }
    get planContact(): IBXContact | null {
        return this.init.planContact;
    }

    // === Чек-лист закрываемой задачи ===
    /**
     * Итог чек-листа задачи, которую этот отчёт закрывает; null — чек-листы
     * выключены настройкой портала, задачи нет, либо пунктов в ней не было.
     *
     * Заполняется ОДИН раз, ДО прогонки flow-сервисов
     * (`EventReportTaskFlowService.readClosingChecklist`): итог обязан попасть
     * в историю карточки, а её собирает entity-flow — первым в цепочке.
     * Отдельным полем контекста, а не параметром сервисов: читателей трое
     * (поля сущности, таймлайн gsirk, комментарий задачи).
     */
    get taskChecklist(): EventTaskChecklistOutcome | null {
        return this.taskChecklistVo;
    }
    setTaskChecklist(outcome: EventTaskChecklistOutcome | null): void {
        this.taskChecklistVo = outcome;
    }
    private taskChecklistVo: EventTaskChecklistOutcome | null = null;

    // === Политики полей: настройки портала + ось открытых дел ===
    /**
     * Настройки портала, управляющие классами поведения полей.
     *
     * Ставятся ОДИН раз в use-case, до прогонки flow-сервисов (как и итог
     * чек-листа): читателей у них несколько — модель полей собирается для
     * компании, лида и четырёх ролей сделок, и дёргать сервис настроек в
     * каждом из них значило бы шесть Redis-обращений на отчёт.
     *
     * Прогон без явной установки (тесты, легаси-вызовы) работает на
     * дефолтах схемы — см. {@link DEFAULT_FIELD_POLICY_SETTINGS}.
     */
    get fieldPolicySettings(): EventFieldPolicySettings {
        return this.fieldPolicySettingsVo;
    }
    setFieldPolicySettings(settings: EventFieldPolicySettings): void {
        this.fieldPolicySettingsVo = settings;
    }
    private fieldPolicySettingsVo: EventFieldPolicySettings =
        DEFAULT_FIELD_POLICY_SETTINGS;

    /**
     * Правила стадий основной воронки из настроек портала — тем же путём,
     * что и политики полей: один резолв в use-case, читатель — сервис
     * базовой сделки. Без явной установки — дефолт схемы (исключение
     * выключено).
     */
    get stageRuleSettings(): EventStageRuleSettings {
        return this.stageRuleSettingsVo;
    }
    setStageRuleSettings(settings: EventStageRuleSettings): void {
        this.stageRuleSettingsVo = settings;
    }
    private stageRuleSettingsVo: EventStageRuleSettings =
        DEFAULT_STAGE_RULE_SETTINGS;

    /**
     * Называть ли НОВУЮ основную сделку по клиенту (`base_deal_title_assign`).
     * Читатель — сервис базовой сделки. Без явной установки — да (дефолт
     * схемы, поведение до настройки).
     */
    get baseDealTitleAssign(): boolean {
        return this.baseDealTitleAssignVo;
    }
    setBaseDealTitleAssign(assign: boolean): void {
        this.baseDealTitleAssignVo = assign;
    }

    /**
     * Ставить ли компании ответственного работы (настройка портала
     * report_takeover_company_follows_work). Лида не касается.
     */
    get companyFollowsWork(): boolean {
        return this.companyFollowsWorkVo;
    }
    setCompanyFollowsWork(follows: boolean): void {
        this.companyFollowsWorkVo = follows;
    }
    private companyFollowsWorkVo = true;
    private baseDealTitleAssignVo = true;

    /**
     * Пост-отказ (дата следующего звонка после «Отказа») из настроек
     * портала — читатель — сервис пост-отказа. Без явной установки —
     * дефолт схемы (выключено).
     */
    get postFailSettings(): EventPostFailSettings {
        return this.postFailSettingsVo;
    }
    setPostFailSettings(settings: EventPostFailSettings): void {
        this.postFailSettingsVo = settings;
    }
    private postFailSettingsVo: EventPostFailSettings =
        DEFAULT_POST_FAIL_SETTINGS;

    /**
     * «ОП Текущая история работы» в формате старого приложения: `null` —
     * новый формат; строка — включено, это имя автора записи
     * («Имя Фамилия», может быть пустым, если имя не прочиталось).
     */
    get opHistoryLegacyAuthor(): string | null {
        return this.opHistoryLegacyAuthorVo;
    }
    setOpHistoryLegacyAuthor(author: string | null): void {
        this.opHistoryLegacyAuthorVo = author;
    }
    private opHistoryLegacyAuthorVo: string | null = null;

    /**
     * Признаки записей KPI и «ОП История»: каталог признаков портала и тип
     * клиента на момент отчёта. Ставятся один раз до flow-сервисов
     * (`resolveEventReportKpiSigns`); без установки — без признаков и типа.
     */
    get kpiSigns(): EventReportKpiSigns {
        return this.kpiSignsVo;
    }
    setKpiSigns(signs: EventReportKpiSigns): void {
        this.kpiSignsVo = signs;
    }
    private kpiSignsVo: EventReportKpiSigns = NO_KPI_SIGNS;

    /**
     * Ось событий клиента ПОСЛЕ этого отчёта: открытые дела без закрываемой
     * задачи + событие, которое отчёт ставит. `null` — фрейм списка дел не
     * прислал, считать нечего.
     */
    get clientEventAxis(): readonly ClientEvent[] | null {
        if (this.clientEventAxisVo === undefined) {
            this.clientEventAxisVo = buildClientEventAxis({
                openTasks: this.dto.openTasks,
                closingTaskId: Number(this.dto.currentTask?.id) || null,
                planned: this.plannedEvent,
                dateTime: this.dateTime,
            });
        }
        return this.clientEventAxisVo;
    }
    private clientEventAxisVo?: ClientEvent[] | null;

    /**
     * Событие, которое ставит ЭТОТ отчёт; `null` — не ставит.
     *
     * Гейт — `plan.isActive` (а не {@link isPlanned}): при ПЕРЕНОСЕ тип
     * плана не перевыбирают, событие остаётся тем же и просто уезжает на
     * другую дату — но на оси оно после отчёта есть. Тип и название при
     * переносе берутся с отчёта: план их не содержит.
     */
    get plannedEvent(): PlannedEventInput | null {
        if (this.plannedEventVo === undefined) {
            this.plannedEventVo = this.buildPlannedEvent();
        }
        return this.plannedEventVo;
    }
    private plannedEventVo?: PlannedEventInput | null;

    private buildPlannedEvent(): PlannedEventInput | null {
        if (!this.dto.plan?.isActive) return null;
        const deadline = this.planDeadline;
        if (!deadline) return null;
        const eventType = this.planEventType ?? this.reportEventType;
        if (!eventType) return null;
        return {
            eventType,
            name: this.planEventName || this.reportEventName,
            deadline,
            responsibleId: this.planResponsibleId || null,
        };
    }

    // === Result/work-status flags ===
    get resultStatus(): EnumEventItemResultType | null {
        // null — отчёт из списка (недозвон / возврат в ТМЦ): меню результата не открывали.
        // Недозвон — всегда несостоявшийся звонок: фрейм шлёт тип меню,
        // открытого ДО недозвона, и «новое событие» прямо перед недозвоном
        // превращало его в «новое» — KPI и «ОП История» его пропускали
        // (gsirk 08.12.2026; в старом приложении было так же).
        if (this.dto.report?.isNoCall) return null;
        return this.dto.report?.resultStatus ?? null;
    }
    get isResult(): boolean {
        return this.resultStatus === EnumEventItemResultType.RESULT;
    }
    get isNew(): boolean {
        return this.resultStatus === EnumEventItemResultType.NEW;
    }
    get isCancel(): boolean {
        return this.resultStatus === EnumEventItemResultType.CANCEL;
    }
    get isNoResult(): boolean {
        return this.resultStatus === EnumEventItemResultType.NORESULT;
    }
    get workStatusCode(): EnumWorkStatusCode | null {
        return this.dto.report.workStatus?.current?.code ?? null;
    }
    get isInWork(): boolean {
        return (
            this.workStatusCode === EnumWorkStatusCode.inJob ||
            this.workStatusCode === EnumWorkStatusCode.setAside
        );
    }
    get isFail(): boolean {
        return this.workStatusCode === EnumWorkStatusCode.fail;
    }
    get isSuccessSale(): boolean {
        return this.workStatusCode === EnumWorkStatusCode.success;
    }
    /**
     * Работа с клиентом ОКОНЧЕНА: продажа либо отказ (в т.ч. «не ЦА» — он
     * едет по проводам отказным статусом). Общий признак «финала» для
     * правил обнуления полей: ось следующего события после финала врёт по
     * определению — следующего события нет.
     */
    get isFinalOutcome(): boolean {
        return this.isFail || this.isSuccessSale;
    }
    /**
     * ПРИЧИНА ОТКАЗА, которую менеджер действительно выбрал; `null` — селект
     * причины не открывался, и в DTO лежит его дефолт.
     *
     * Единственный источник истины по инварианту «`op_efield_fail_reason` /
     * KPI `op_fail_reason` заполняет ТОЛЬКО финальный отказ типа „Отказ“».
     * Почему getter, а не проверка по месту: читателей трое (поля сущности,
     * items KPI, подпись финальной записи), и разъехавшиеся гейты уже дали
     * баг — поля сущности писали причину при ЛЮБОМ типе отказа.
     *
     * Что отсекается:
     *  - НЕ отказ: селекты отказа фронт присылает всегда (`isActive` по
     *    проводам не едет), а менеджер их даже не открывал;
     *  - тип отказа не «Отказ» (`failure`): при garant/go/territory/…
     *    фронт селект причины НЕ показывает
     *    (`event-report-util.ts::applyFailType`), но шлёт его дефолт
     *    «Не было времени» — раньше он и уезжал в CRM и в KPI, делая
     *    аналитику отказов недостоверной;
     *  - «не ЦА»: там отказные селекты не выбирались вовсе.
     */
    get failReasonCode(): string | null {
        if (!this.isFail || this.isNotCa) return null;
        if (this.dto.report?.failType?.current?.code !== 'failure') return null;
        return this.dto.report?.failReason?.current?.code ?? null;
    }
    /**
     * Тип отказа — ровно тот, что выбрал менеджер, и только когда отказ
     * действительно оформлен.
     *
     * Тот же класс дефекта, что у {@link failReasonCode}: справочник типов
     * строится с `current = items[0]` («Гарант/Запрет»), фронт шлёт его при
     * ЛЮБОМ отчёте, а гейт в KPI стоял только на «не ЦА». Результативный
     * отчёт «в работе» уносил в сводку тип отказа, которого не было, — и
     * отчётность по типам отказа врала так же, как по причинам.
     *
     * Перспективность (`op_prospects_type`) отдельного гейта не требует:
     * её ветка отсекает «в работе», продажу и «не ЦА», и по исключению
     * остаётся только отказ.
     */
    get failTypeCode(): string | null {
        if (!this.isFail || this.isNotCa) return null;
        return this.dto.report?.failType?.current?.code ?? null;
    }
    /**
     * Клиент НЕЦЕЛЕВОЙ: менеджер квалифицировал отказ как «не ЦА». Тип «не ЦА»
     * обязателен при таком отказе (см. `LeadRequestSyncDto.notCaTypeCode`),
     * поэтому его наличие и есть признак.
     *
     * Сигнал общий для лида и сделки: лид уезжает в статус «Не ЦА», сделка
     * ОП — в отдельный отказной финал «Не ЦА» вместо общего «Отказа».
     */
    get isNotCa(): boolean {
        return Boolean(this.dto.leadSync?.notCaTypeCode);
    }

    // === Plan flags ===
    get isPlanned(): boolean {
        return Boolean(this.dto.plan?.isPlanned && this.dto.plan?.isActive);
    }
    /**
     * ПЕРЕНОС события: отчитались не результатом, а план не выключили.
     *
     * Опираться на {@link isPlanned} здесь нельзя: он требует выбранного типа
     * плана, а при переносе тип не меняют — событие то же самое, просто уезжает
     * на другую дату. Из-за этого «Не очень» без правки типа не считалось
     * переносом: задача закрывалась (complete), новая не создавалась (add под
     * тем же isPlanned), и клиент молча выпадал из обзвона.
     *
     * Выключенный план («Без плана») переносом не считается — там менеджер
     * фиксирует недозвон и не назначает следующий шаг; задачу в этом случае
     * не трогает и task-flow.
     *
     * Финальный статус («Отказ»/«Продажа») переносом не бывает по определению:
     * работа с клиентом окончена, и задачу нужно ЗАКРЫТЬ, даже если менеджер
     * пришёл в отчёт кнопкой «Не очень» и не выключал план руками (выключить
     * его на финальном статусе не даёт и сам экран — колонка плана там
     * схлопнута в «не планируется»).
     */
    get isExpired(): boolean {
        return (
            !this.isResult &&
            !this.isNew &&
            !this.isFail &&
            !this.isSuccessSale &&
            Boolean(this.dto.plan?.isActive)
        );
    }
    get planEventType(): EventReportEventType | null {
        const code = this.dto.plan?.type?.current?.code;
        return code ? this.normalizeEventType(code) : null;
    }
    get planEventName(): string {
        return this.dto.plan?.name ?? '';
    }
    /**
     * Дедлайн плана как момент времени портала; null — план без дедлайна.
     * Сырую строку `dto.plan.deadline` наружу не отдаём: она без таймзоны,
     * и записанная в Bitrix как есть разъезжается на не-московских порталах.
     * Целевые форматы — только через {@link BitrixDateTime}.
     */
    get planDeadline(): BitrixDateTime | null {
        if (this.planDeadlineVo === undefined) {
            const raw = this.dto.plan?.deadline?.trim() ?? '';
            this.planDeadlineVo = raw ? this.dateTime.fromInput(raw) : null;
        }
        return this.planDeadlineVo;
    }
    private planDeadlineVo?: BitrixDateTime | null;
    /**
     * Флаг «важная» из UI планирования (todo2508-02 №10): менеджер отметил
     * задачу важной руками. Отдельно от «важных» ТИПОВ событий
     * (IMPORTANT_PLAN_TYPES в task-flow): флаг поднимает приоритет любому
     * типу, тип — сам по себе. Старые сборки фрейма поле не шлют — false.
     */
    get isPlanMarkedImportant(): boolean {
        return Boolean(this.dto.plan?.isImportant);
    }
    get planResponsibleId(): number {
        return Number(this.dto.plan?.responsibility?.ID ?? 0);
    }

    /**
     * ЗА КЕМ РАБОТА и кому она засчитывается.
     *
     * Продажа И ОТКАЗ по существующей основной сделке закрываются на её
     * ОТВЕТСТВЕННОГО, а не на того, кто нажал (решения владельца
     * 28.09.2026): сделка не переназначается, «Менеджер по продажам» и KPI
     * финала — ответственному сделки. Во всех остальных случаях — как
     * раньше, ответственный плана.
     *
     * Исключение — сделка, забранная перехватом (у бота обзвона или у
     * коллеги): итог и сама сделка — за тем, кто отчитался.
     */
    get workResponsibleId(): number {
        if (this.isFinalOutcome && !this.takeover?.takenDeal) {
            const owner = Number(
                (this.currentBaseDeal as Record<string, unknown> | null)
                    ?.ASSIGNED_BY_ID,
            );
            if (Number.isInteger(owner) && owner > 0) return owner;
        }
        return this.planResponsibleId;
    }
    get planCreatedById(): number {
        return Number(this.dto.plan?.createdBy?.ID ?? 0);
    }

    // === Режим руководителя ===
    /**
     * Руководитель, отчитавшийся ЗА сотрудника; null — обычный отчёт.
     *
     * Ставится ОДИН раз в use-case, после проверки по структуре отдела
     * (`EventReportActingManagerService.resolve`): сырое поле DTO приходит с
     * клиента, и читатели пометки (история, таймлайн, задача, KPI) не
     * должны каждый решать, верить ли ему.
     */
    get actingManager(): ActingManagerMark | null {
        return this.actingManagerVo;
    }
    setActingManager(mark: ActingManagerMark | null): void {
        this.actingManagerVo = mark;
    }
    private actingManagerVo: ActingManagerMark | null = null;

    /**
     * Пометка «кто отчитался» одной строкой; '' — обычный отчёт.
     *
     * Отдельным геттером, а НЕ префиксом в {@link reportComment}: комментарий
     * читают причина доработки и поля отказа, и подпись руководителя
     * протекла бы в них как слова клиента.
     */
    get actingManagerNote(): string {
        return this.actingManagerVo
            ? actingManagerNote(this.actingManagerVo)
            : '';
    }

    /** «Назначено сотруднику: Имя» — кому руководитель записал шаг; '' — нет. */
    get actingManagerEmployeeNote(): string {
        return this.actingManagerVo
            ? actingManagerEmployeeNote(this.actingManagerVo)
            : '';
    }

    /** Обе строки пометки одной строкой — для комментария KPI. */
    get actingManagerInlineNote(): string {
        return this.actingManagerVo
            ? actingManagerInlineNote(this.actingManagerVo)
            : '';
    }

    // === Report flags ===
    get reportEventType(): EventReportEventType | null {
        const code = this.dto.currentTask?.eventType;
        return code ? this.normalizeEventType(code) : null;
    }
    /**
     * Имя события отчёта.
     *
     * Фрейм присылает `name` уже разобранным из заголовка задачи. Разбор
     * старых сборок терял имя (глобальный стрип типовых слов обнулял
     * заголовок вида «Доработка» и откусывал кусок от «Звонок по
     * решению»), и KPI-запись уезжала безымянной — «Доработка: » без
     * названия, todo3108 №3. Поэтому пустое имя достаётся из СЫРОГО
     * заголовка: секции разделены двойным пробелом, вторая — имя события.
     */
    get reportEventName(): string {
        const name = this.dto.currentTask?.name?.trim() ?? '';
        if (name) return name;
        return eventNameFromTaskTitle(this.dto.currentTask?.title ?? '');
    }
    get isNoCall(): boolean {
        return Boolean(this.dto.report?.isNoCall);
    }
    get reportComment(): string {
        return this.dto.report?.description ?? '';
    }

    // === Presentation flags ===
    /**
     * Презентация проведена — единственный источник для KPI, «ОП История»,
     * полей карточек, старого списка «Презентации» и связи с лидом.
     *
     * Нерезультативный отчёт (и недозвон) по задаче-презентации — это
     * несостоявшаяся презентация, даже если фрейм прислал отметку
     * «проведена». Сделка и смарт презентации решают по результату отчёта,
     * и без этого правила расходились: они — «Не состоялась», а KPI —
     * «Презентация состоялась» (garantservisvoronezh, компания 57433,
     * 14.12.2026: чип «презентация проведена» в форме «Нерезультативно»).
     * Правило на сервере держит и старые сборки фрейма.
     *
     * На непрезентационной задаче отметка по-прежнему значит спонтанную
     * презентацию — её результат отчёта не задевает.
     *
     * В режиме ТМЦ проведённых презентаций не бывает: сотрудник ТМЦ подаёт
     * заявку, проводит менеджер ОП. Форма же отмечает «проведена» сама при
     * результативном отчёте по задаче-презентации — и у клиента рос счётчик
     * презентаций, менялась дата последней (29.12.2026).
     */
    get isPresentationDone(): boolean {
        if (this.isTmcMode) return false;
        if (!this.dto.presentation?.isPresentationDone) return false;
        const isFailedPresentationTask =
            this.reportEventType === 'presentation' &&
            (this.isNoResult || this.isNoCall);
        return !isFailedPresentationTask;
    }
    get isUnplannedPresentation(): boolean {
        if (!this.isPresentationDone) return false;
        if (this.reportEventType !== 'presentation') return true;
        /*
         * Fallback: отчёт «презентация», но живой pres-сделки нет (удалили,
         * либо работа началась ХО-хуком из лида и презентаций ещё не было).
         * Раньше ветка «update текущей pres-сделки» молча глотала событие —
         * ни сделки, ни KPI. Факт «презентация проведена» обязан
         * фиксироваться всегда → трактуем как незапланированную.
         */
        return !this.currentPresDeal;
    }
    get isPresentationCanceled(): boolean {
        return Boolean(this.dto.currentTask?.isPresentationCanceled);
    }

    /**
     * Ответы анкеты «5К/Хвост» ИЗ PAYLOAD отчёта — нормализованные:
     * whitelist кодов, trim, обрезка по общему лимиту (те же правила, что у
     * легаси-ручки: один смысл — один формат). Блока в payload нет — пустая
     * структура, и поток ведёт себя ровно как раньше.
     *
     * Чистое чтение dto без единого обращения к Битриксу: анкета — такой же
     * ответ при отчёте, как и портальные анкеты смартов, и приезжает вместе
     * с ним. Именно поэтому у нового пути нет ловушки «анкету отправили
     * после отчёта — писать было нечего».
     *
     * Сводки, которых фрейм не прислал, дособираются из ответов
     * (`withPresentationSurveySummaries`) — поверх ответов и сводок, уже
     * лежащих на карточках клиента (`readStoredPresentationSurvey`): отчёт
     * с пропущенными пунктами не должен перезаписать сводку неполной.
     */
    get presentationSurvey(): PresentationSurveyValues {
        return (this.presentationSurveyVo ??= withPresentationSurveySummaries(
            normalizePresentationSurvey(this.dto.presentation?.survey),
            () =>
                readStoredPresentationSurvey(this.portal, {
                    lead: this.lead,
                    baseDeal: this.currentBaseDeal,
                    company: this.company,
                }),
        ));
    }
    private presentationSurveyVo?: PresentationSurveyValues;

    // === Misc ===
    get isPostSale(): boolean {
        return Boolean(this.dto.isPostSale);
    }
    get isNeedReturnToTmc(): boolean {
        return Boolean(this.dto.returnToTmc?.isActive);
    }
    /**
     * Поля привязки создаваемой/обновляемой сделки к владельцу контекста.
     * Для владельца-сделки новые связанные сделки наследуют её лид: своей
     * компании у неё по определению нет, а лид-первоисточник — есть часто.
     */
    get ownerLinkFields(): Record<string, string> {
        if (this.entityType === EEventReportEntityType.COMPANY) {
            return { COMPANY_ID: String(this.entityId) };
        }
        if (this.entityType === EEventReportEntityType.LEAD) {
            return { LEAD_ID: String(this.entityId) };
        }
        const ownerLeadId = Number(
            (this.ownerDeal as Record<string, unknown> | null)?.['LEAD_ID'] ??
                0,
        );
        return ownerLeadId > 0 ? { LEAD_ID: String(ownerLeadId) } : {};
    }

    get isDealFlow(): boolean {
        // leadOnly: сделки не создаём и не двигаем — событие живёт в самом
        // лиде (поля, стадия, списки). Осознанное изменение поведения
        // лид-встроек: раньше отчёт от лида создавал базовую сделку.
        if (this.strategy === EEventReportFlowStrategy.LEAD_ONLY) return false;
        /*
         * Продажа и отказ двигают воронку САМИ ПО СЕБЕ: их итоговая стадия
         * (sales_success / sales_fail) не зависит от типа события. Раньше
         * гейт по типу выключал deal-flow целиком, и отчёт «продажа» без
         * задачи и без плана не менял ни одной сделки.
         */
        if (this.isSuccessSale || this.isFail) return true;
        // sales_base сделка нужна если есть тип события (хоть какой-то план/отчёт)
        return Boolean(this.planEventType || this.reportEventType);
    }

    /**
     * Коды плана (`EnumEventPlanCode`) и коды задачи (`EnumTaskEventType`) —
     * два разных набора; здесь оба сводятся к одному внутреннему алфавиту
     * `EventReportEventType`.
     *
     * Что сводится:
     *  - `cold` (код плана) → `xo` — исторически;
     *  - `in_progress`/`money_await` (старые сборки фрейма) → `hot`/`moneyAwait`;
     *  - `event` (тип задачи не распознан) и `ss` (сервисный сигнал) → `warm`:
     *    своего кода в отчётности у них нет, по смыслу это разговор с клиентом.
     *
     * Что проходит как есть: `xo`, `xoRequest`, `xoLead`, `warm`, `presentation`,
     * `hot`, `moneyAwait`, `supply` — они уже в алфавите отчётности.
     *
     * Возврат ВСЕГДА типизирован и никогда не пуст: раньше несведённый код
     * проезжал сюда строкой и гасился приведением `as EventReportEventType`,
     * из-за чего он не совпадал ни с лестницей стадий
     * (`SALES_BASE_EVENT_ORDER`), ни с маппингом KPI — отчёт уходил успешно,
     * а записи молча пропадали. Неизвестный код теперь падает в
     * {@link UNKNOWN_EVENT_TYPE_FALLBACK}, а не теряется.
     */
    /**
     * Нормализация кода события — общая с stage-predict
     * (normalizeEventReportEventType): предикт обязан считать стадию тем же
     * алфавитом, что и реальный прогон.
     */
    private normalizeEventType(raw: string): EventReportEventType {
        return normalizeEventReportEventType(raw);
    }
}
