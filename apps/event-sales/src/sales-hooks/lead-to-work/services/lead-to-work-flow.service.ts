import { Logger } from '@nestjs/common';
import { BitrixService, IBXLead } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { LeadUfDefinitions } from '../../../shared/portal-fields';
import { IBatchGroupBuffer } from '../../../shared/batch/batch-group-buffer.interface';
import { ResolvedLeadToWorkItem } from '../dto/lead-to-work.dto';
import { LeadToWorkContext } from './lead-to-work-context.service';
import { LeadToWorkStagePlan } from './lead-to-work-stage.resolver';
import {
    LeadRequestDetection,
    LeadRequestDetectorService,
} from './lead-request-detector.service';
import {
    ILeadToWorkKpiRefs,
    LeadToWorkKpiService,
} from './lead-to-work-kpi.service';
import {
    buildColdTaskTitle,
    LEAD_WORK_KIND,
} from '../../../shared/event-title';
import { IXoEventContext } from './models/xo-event-entity.model';
import {
    CALL_TASK_PREFIX,
    XO_TASK_PREFIX,
} from './flows/lead-to-work-flow.base';
import { DealConsolidationService } from './flows/deal-consolidation.service';
import { CompanyFlowService } from './flows/company-flow.service';
import { DealFlowOptions, DealFlowService } from './flows/deal-flow.service';
import { LeadFlowService, xoPrevResponsible } from './flows/lead-flow.service';
import { TaskFlowService } from './flows/task-flow.service';
import { CrmRelationsReassignService } from '../../../shared/crm-relations';
import { WorkTakeoverService } from '../../../shared/work-takeover';
import { clientTitleOrNull } from '../../../shared/client-title';
import { clientTypeSnapshot } from '../../../client-type/lib/client-type-snapshot';

export { CALL_TASK_PREFIX, XO_TASK_PREFIX };

/** Итог постановки команд по одному лиду. */
export interface LeadToWorkQueuedPlan {
    companyCmd?: string;
    dealCmd?: string;
    xoCmd?: string;
    leadCmd?: string;
    taskAddCmd?: string;
    reused: boolean;
    /**
     * Существующая основная сделка ПОСЛЕ консолидации. Контекст до неё мог
     * указывать на закрытую сделку (to_base_sales), и тогда таймлайн,
     * данные заявки и зеркало дублей уезжали бы в закрытую.
     */
    existingBaseDealId?: number | null;
    tasksMoved: number;
    tasksClosed: number;
    /** Открытые дела CRM лида/сделки, переданные новому ответственному. */
    activitiesMoved: number;
    /** Лишние ОТКРЫТЫЕ сделки лида, закрытые в fail (пары не плодятся). */
    extraDealsClosed: number;
    /** Лид распознан как заявка (лидоген/сайт) — см. LeadRequestDetector. */
    isRequest: boolean;
    /** KPI «Холодный звонок Запланирован» поставлен в группу (ХО-ветка). */
    kpiPlanned: boolean;
    /** KPI «Не состоялся» прежнему ответственному (передача обзвона). */
    kpiNotHeld: boolean;
    warnings: string[];
}

type BxRow = Record<string, unknown>;

/** Что нужно для присоединения повторной заявки к основной сделке. */
export interface ILeadToWorkJoinInput {
    mainDealId: number;
    /** Строка основной сделки (стадия, контакты, история, поля). */
    mainDealRow: BxRow;
    mainCompanyId: number | null;
    /** Открытые задачи основной сделки — «одна задача ХО». */
    openMainTasks: readonly BxRow[];
    /** Запись в историю основной сделки. */
    historyText: string;
}

/**
 * Сколько контактов лида переназначать в группе лида: команды уходят одним
 * batch'ем вместе со сделками и задачами, а у лида контактов обычно 1–2.
 */
const MAX_CONTACTS_REASSIGN = 10;

/**
 * ОРКЕСТРАТОР записи «лид → работа»: одна группа буфера, порядок
 * company → deal → xo → lead → задачи → KPI. Ссылки между командами —
 * `$result[cmd]`, поэтому вся группа обязана уехать одним batch'ем.
 *
 * Сам ничего не пишет: за каждую сущность отвечает свой flow-сервис
 * (`flows/*`), за значения полей — модели (`models/*`), за KPI —
 * LeadToWorkKpiService. Здесь только последовательность шагов, передача
 * ссылок между ними и сборка итога — чтобы «где что происходит» читалось
 * с одного экрана.
 *
 * НЕ @Injectable: new LeadToWorkFlowService(bitrix, portal, ufDefinitions).
 */
export class LeadToWorkFlowService {
    private readonly logger = new Logger(LeadToWorkFlowService.name);
    private readonly detector: LeadRequestDetectorService;
    private readonly kpi: LeadToWorkKpiService;
    private readonly consolidation: DealConsolidationService;
    private readonly companyFlow: CompanyFlowService;
    private readonly dealFlow: DealFlowService;
    private readonly leadFlow: LeadFlowService;
    private readonly taskFlow: TaskFlowService;
    private readonly relations: CrmRelationsReassignService;
    private readonly takeover: WorkTakeoverService;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        /**
         * Фактические определения UF-полей лида с портала (привязки crm).
         * От них зависит ФОРМАТ значения связей; пусто — дефолт с префиксом.
         */
        ufDefinitions: LeadUfDefinitions = {},
        /** Имена сотрудников для читаемой истории; нет — пишем id. */
        private readonly userNames: Record<number, string> = {},
        /** Настройки портала для записи сделок; нет — поведение по умолчанию. */
        dealOptions: DealFlowOptions = { assignBaseDealTitle: true },
        /** false — «ОП Текущая история работы» не трогаем (старый формат gsirk). */
        private readonly writeOpHistory: boolean = true,
    ) {
        this.detector = new LeadRequestDetectorService(portal);
        this.kpi = new LeadToWorkKpiService(bitrix, portal);
        this.consolidation = new DealConsolidationService(bitrix, portal);
        this.companyFlow = new CompanyFlowService(bitrix, portal);
        this.dealFlow = new DealFlowService(bitrix, portal, dealOptions);
        this.leadFlow = new LeadFlowService(bitrix, portal, ufDefinitions);
        this.taskFlow = new TaskFlowService(bitrix, portal);
        this.relations = new CrmRelationsReassignService(bitrix);
        this.takeover = new WorkTakeoverService(bitrix);
    }

    queue(
        item: ResolvedLeadToWorkItem,
        ctx: LeadToWorkContext,
        plan: LeadToWorkStagePlan,
        buffer: IBatchGroupBuffer,
        /** Инициатор операции — автор KPI-событий; нет — ответственный. */
        authorId: number | null = null,
    ): LeadToWorkQueuedPlan {
        // Заявка или просто лид: явный флаг робота главнее автодетекта
        // (робот воронки заявок ЗНАЕТ природу лида; поля могут быть пусты).
        const detection = this.detect(item, ctx);

        // Инвариант «одна открытая пара»: лишние сделки закрываются ДО
        // записи, дальше работаем с главной основной и главной ХО.
        const consolidated = this.consolidation.consolidate(
            item,
            ctx,
            plan,
            buffer,
        );
        ctx = consolidated.ctx;

        const result: LeadToWorkQueuedPlan = {
            reused: !!ctx.existingOurDeal,
            existingBaseDealId: ctx.existingOurDeal
                ? Number(ctx.existingOurDeal.ID)
                : null,
            tasksMoved: 0,
            tasksClosed: 0,
            activitiesMoved: 0,
            extraDealsClosed: consolidated.closed,
            isRequest: detection.isRequest,
            kpiPlanned: false,
            kpiNotHeld: false,
            warnings: [...consolidated.warnings],
        };

        const eventName = this.eventName(item, ctx.lead);
        const xoTitle = this.xoTitle(eventName, detection);
        /*
         * Контекст события ХО: по нему модели считают событийные поля
         * (xo_name/xo_date/call_next_date/op_history/op_work_status…) — тот
         * же набор, что пишет классический холодный обзвон. null — ветка не
         * ХО либо дедлайн не распознан: событийные поля просто не пишутся.
         */
        const eventCtx =
            item.isXo === 'Y'
                ? this.eventContext(item, eventName, authorId)
                : null;

        // === Компания: существующую берём за основу, новую — по флагу.
        const company = this.companyFlow.queue(item, ctx, eventCtx, buffer);
        result.companyCmd = company.createdCmd;

        // === Основная сделка ОП: reuse или создание.
        const baseDeal = this.dealFlow.queueBase(
            item,
            ctx,
            plan,
            company.ref,
            eventCtx,
            buffer,
        );
        result.dealCmd = baseDeal.cmd;

        // === ХО-сделка (isXo=Y).
        const xoDeal = this.dealFlow.queueXo(
            item,
            ctx,
            plan,
            xoTitle,
            company.ref,
            eventCtx,
            buffer,
            // Корневая основная: реальный id либо $result[…] того же батча.
            baseDeal.ref,
        );
        result.xoCmd = xoDeal.cmd;

        // === Лид: стадия, ответственный, связи, метки, история.
        const lead = this.leadFlow.queue(
            item,
            ctx,
            plan,
            {
                dealRef: baseDeal.ref ?? '',
                xoRef: xoDeal.ref,
                detection,
                eventCtx,
                hasCompany: Boolean(ctx.company || company.createdCmd),
                userNames: this.userNames,
            },
            buffer,
        );
        result.leadCmd = lead.cmd;
        result.warnings.push(...lead.warnings);

        /*
         * === Контакты лида — тому же ответственному. ХО передаёт работу
         * целиком: клиент, у которого сделка и лид у нового менеджера, а
         * контакт у прежнего, звонит «не тому» (решение владельца
         * 17.09.2026). Контакты уже прочитаны контекстом — новых запросов
         * нет; группа общая, поэтому число команд ограничено.
         */
        if (item.isXo === 'Y') {
            this.relations.queueContactsResponsible(
                buffer,
                ctx.contactIds.slice(0, MAX_CONTACTS_REASSIGN),
                item.responsible,
                `lw_ct_${item.leadId}`,
            );
        }

        // === Задачи: перенос с префиксом «Звонок» либо закрытие + новая.
        const tasks = this.taskFlow.queue(
            item,
            ctx,
            {
                eventName,
                xoTitle,
                companyRef: company.ref,
                dealRef: baseDeal.ref ?? '',
                xoRef: xoDeal.ref,
            },
            buffer,
        );
        result.tasksMoved = tasks.tasksMoved;
        result.tasksClosed = tasks.tasksClosed;
        result.taskAddCmd = tasks.addCmd;
        result.warnings.push(...tasks.warnings);

        /*
         * === Дела CRM (напоминания роботов, звонки, встречи) — тому же
         * ответственному, что и задачи. Сделка 84879 (22.09.2026): «Поставить
         * оценку заявке» роботы повесили на одного, вела заявку другая.
         * Дела уже прочитаны контекстом; taskMode=none — работу не трогаем.
         */
        if (item.taskMode !== 'none') {
            result.activitiesMoved = this.takeover.queue(
                buffer,
                {
                    tasks: [],
                    activities: ctx.openActivities ?? [],
                    warnings: [],
                },
                item.responsible,
                `lw_act_${item.leadId}`,
            ).activitiesMoved;
        }

        // === KPI/History (только ХО-ветка) — в ТУ ЖЕ группу, до endGroup().
        this.queueKpi(
            item,
            ctx,
            {
                eventName,
                detection,
                authorId,
                companyRef: company.ref,
                dealRef: baseDeal.ref ?? '',
                xoRef: xoDeal.ref,
                // «Взят в работу» — только когда основная создаётся этим
                // батчем; переиспользованная наша сделка — не новое взятие.
                takenToWork: !result.reused,
                dealRow: ctx.existingOurDeal ?? null,
            },
            buffer,
            result,
        );

        return result;
    }

    /**
     * ПОВТОРНАЯ ЗАЯВКА: лид присоединяется к существующей основной сделке
     * клиента вместо создания новой пары (решения владельца 28.09.2026).
     *
     * Одна группа буфера, как у queue(): сделка → лид → контакты → задача
     * → дела → KPI. Компания не создаётся (клиент уже есть), ХО-сделка не
     * создаётся (обзвон ведёт одна задача ХО у основной), консолидация не
     * вызывается (не закрываем «лишние» сделки клиента).
     */
    queueJoin(
        item: ResolvedLeadToWorkItem,
        ctx: LeadToWorkContext,
        plan: LeadToWorkStagePlan,
        join: ILeadToWorkJoinInput,
        buffer: IBatchGroupBuffer,
        authorId: number | null = null,
    ): LeadToWorkQueuedPlan {
        const detection = this.detect(item, ctx);
        const result: LeadToWorkQueuedPlan = {
            reused: true,
            tasksMoved: 0,
            tasksClosed: 0,
            activitiesMoved: 0,
            extraDealsClosed: 0,
            isRequest: detection.isRequest,
            kpiPlanned: false,
            kpiNotHeld: false,
            warnings: [],
        };
        const eventName = this.eventName(item, ctx.lead);
        const xoTitle = this.xoTitle(eventName, detection);
        const eventCtx = this.eventContext(item, eventName, authorId);
        const mainId = String(join.mainDealId);
        const companyId = ctx.company
            ? Number(ctx.company.ID)
            : join.mainCompanyId;

        const deal = this.dealFlow.queueJoinBase(
            item,
            ctx,
            join.mainDealRow,
            join.historyText,
            buffer,
        );
        result.dealCmd = deal.cmd;

        const lead = this.leadFlow.queue(
            item,
            ctx,
            plan,
            {
                dealRef: mainId,
                xoRef: null,
                detection,
                eventCtx,
                hasCompany: Boolean(companyId),
                userNames: this.userNames,
            },
            buffer,
        );
        result.leadCmd = lead.cmd;
        result.warnings.push(...lead.warnings);

        this.relations.queueContactsResponsible(
            buffer,
            ctx.contactIds.slice(0, MAX_CONTACTS_REASSIGN),
            item.responsible,
            `lw_ct_${item.leadId}`,
        );

        const task = this.taskFlow.ensureXoTask(
            item,
            {
                xoTitle,
                mainDealId: join.mainDealId,
                companyId,
                openMainTasks: join.openMainTasks,
            },
            buffer,
        );
        result.tasksMoved = task.tasksMoved;
        result.taskAddCmd = task.addCmd;
        result.warnings.push(...task.warnings);

        result.activitiesMoved = this.takeover.queue(
            buffer,
            { tasks: [], activities: ctx.openActivities ?? [], warnings: [] },
            item.responsible,
            `lw_act_${item.leadId}`,
        ).activitiesMoved;

        this.queueKpi(
            item,
            ctx,
            {
                eventName,
                detection,
                authorId,
                companyRef: companyId ? String(companyId) : null,
                dealRef: mainId,
                xoRef: null,
                // Повторная заявка к открытой основной — работа уже взята.
                takenToWork: false,
                dealRow: join.mainDealRow,
            },
            buffer,
            result,
        );
        return result;
    }

    /* ------------------------------------------------------------------ */

    /**
     * Природа лида. Приоритет — от самого знающего источника к догадке:
     *  1. `workKind` — Битрикс сказал прямо (заявка / лид / обычный ХО);
     *  2. `isRequest` — legacy-флаг роботов, различает только заявку и ХО;
     *  3. автодетект по полям лида — запасной вариант.
     *
     * Входящий лид (`lead`) остаётся ЗАЯВКОЙ по бизнес-смыслу (`isRequest`):
     * site-метки, ожидание подтверждения и SLA у него те же, отличается
     * только слово в заголовке и код события в KPI.
     */
    private detect(
        item: ResolvedLeadToWorkItem,
        ctx: LeadToWorkContext,
    ): LeadRequestDetection {
        if (item.workKind) {
            return {
                isRequest: item.workKind !== LEAD_WORK_KIND.cold,
                kind: item.workKind,
                signals: [`вид работы от робота workKind=${item.workKind}`],
            };
        }
        if (item.isRequest === 'Y') {
            return {
                isRequest: true,
                kind: LEAD_WORK_KIND.request,
                signals: ['флаг робота isRequest=Y'],
            };
        }
        if (item.isRequest === 'N') {
            return {
                isRequest: false,
                kind: LEAD_WORK_KIND.cold,
                signals: [],
            };
        }
        return this.detector.detect(ctx.lead as unknown as BxRow);
    }

    /**
     * KPI/History ХО-ветки — в ту же batch-группу лида (ссылки $result
     * на создаваемые сделки валидны только до endGroup()).
     *
     * Передача обзвона: прежнему ответственному пишется «Не состоялся»,
     * новому — «Запланирован». Старые элементы списков не трогаются.
     */
    private queueKpi(
        item: ResolvedLeadToWorkItem,
        ctx: LeadToWorkContext,
        input: {
            eventName: string;
            detection: LeadRequestDetection;
            authorId: number | null;
            companyRef: string | null;
            dealRef: string;
            xoRef: string | null;
            /** Основная сделка создаётся этим батчем — признак «Взят в работу». */
            takenToWork: boolean;
            /** Строка существующей основной сделки (тип клиента); нет — null. */
            dealRow: object | null;
        },
        buffer: IBatchGroupBuffer,
        result: LeadToWorkQueuedPlan,
    ): void {
        if (item.isXo !== 'Y') return;

        const refs: ILeadToWorkKpiRefs = {
            leadId: item.leadId,
            companyRef: input.companyRef,
            baseDealRef: input.dealRef,
            xoDealRef: input.xoRef,
            companyId: ctx.company ? Number(ctx.company.ID) : null,
        };
        /*
         * fromBitrixField, а НЕ fromPortalInput: дедлайн может прийти из
         * поля карточки, а там Битрикс отдаёт ISO со смещением
         * (`2026-09-13T16:16:12+03:00`), на котором fromPortalInput
         * БРОСАЕТ. Здесь вызов не обёрнут в try — падение утащило бы всю
         * обработку лида из-за необязательного KPI-поля.
         */
        const deadline = BitrixDateTime.fromBitrixField(
            item.deadline,
            this.portal.getTimezone(),
        );

        const prev = xoPrevResponsible(ctx);
        if (prev && prev !== item.responsible) {
            this.kpi.queueNotHeld(
                {
                    refs,
                    name: input.eventName,
                    kind: input.detection.kind,
                    prevResponsibleId: prev,
                    authorId: input.authorId,
                },
                buffer,
            );
            result.kpiNotHeld = true;
        }

        this.kpi.queuePlanned(
            {
                refs,
                name: input.eventName,
                kind: input.detection.kind,
                responsibleId: item.responsible,
                authorId: input.authorId,
                deadline,
                takenToWork: input.takenToWork,
                // Тип клиента: компания → существующая основная сделка
                // (новая создаётся этим батчем и строки не имеет) → лид.
                clientType: clientTypeSnapshot(this.portal, {
                    company: ctx.company,
                    deal: input.dealRow,
                    lead: ctx.lead,
                }),
            },
            buffer,
        );
        result.kpiPlanned = true;
    }

    /**
     * Общий контекст события ХО для всех моделей сущностей. Дедлайн — из
     * запроса ЛИБО из поля карточки (см. resolveLeadToWorkIntent); строка
     * не парсится (робот прислал мусор) → null, и событийные поля времени
     * просто не пишутся (graceful).
     */
    private eventContext(
        item: ResolvedLeadToWorkItem,
        eventName: string,
        authorId: number | null,
    ): IXoEventContext | null {
        const tz = this.portal.getTimezone();
        // fromBitrixField: дедлайн может прийти из поля карточки (ISO со
        // смещением), а не только из запроса. Null отдаётся вместо
        // исключения — событийные поля ХО просто не пишутся.
        const deadline = BitrixDateTime.fromBitrixField(item.deadline, tz);
        if (!deadline) {
            if (item.deadline) {
                this.logger.warn(
                    `[event-fields] дедлайн «${item.deadline}» не распознан — событийные поля ХО пропущены`,
                );
            }
            return null;
        }
        return {
            eventName,
            deadline,
            responsibleId: item.responsible,
            xoCreatedById: authorId ?? item.responsible,
            timezone: tz,
            writeOpHistory: this.writeOpHistory,
        };
    }

    /**
     * Заголовок ХО-задачи со СЛОВОМ вида: «Холодный обзвон. Заявка. {name}»,
     * «Холодный обзвон. Лид. {name}» либо «Холодный обзвон {name}».
     *
     * Это единственный канал, по которому вид холодной работы доезжает до
     * фрейма: он разбирает заголовок (`parseTaskTitle`) и по нему шлёт в
     * отчёт `xoRequest` / `xoLead` / `xo`. Формат общий с event-report —
     * см. `buildColdTaskTitle`.
     */
    private xoTitle(
        eventName: string,
        detection: LeadRequestDetection,
    ): string {
        return buildColdTaskTitle(XO_TASK_PREFIX, detection.kind, eventName);
    }

    /**
     * Название события: имя из хука → название компании → название лида.
     * Заглушки вместо названия («Холодный обзвон», ИНН в «Название
     * компании» — лид 196219) пропускаются, см. clientTitleOrNull.
     */
    private eventName(item: ResolvedLeadToWorkItem, lead: IBXLead): string {
        const row = lead as unknown as BxRow;
        return (
            clientTitleOrNull(item.name) ??
            clientTitleOrNull(row.COMPANY_TITLE) ??
            this.text(row.TITLE) ??
            `Лид ${item.leadId}`
        );
    }

    private text(raw: unknown): string | null {
        if (typeof raw === 'string') {
            const value = raw.trim();
            return value || null;
        }
        if (typeof raw === 'number' || typeof raw === 'bigint') {
            return String(raw);
        }
        return null;
    }
}
