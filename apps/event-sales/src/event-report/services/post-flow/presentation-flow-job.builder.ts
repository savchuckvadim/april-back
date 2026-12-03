import { EnumEventSmartFlow, findSmartKindByFlow } from '@lib/portal-lib/pbx';
import { PresentationFlowJobData } from '../../../presentation-flow/dto/presentation-flow-job.dto';
import {
    derivePresentationOutcome,
    isPresentationMoveOutcome,
    PRESENTATION_OUTCOME,
} from '../../../presentation-flow/lib/presentation-outcome';
import { buildPresentationSurveySnapshot } from '../../../presentation-flow/lib/presentation-survey-snapshot';
import {
    buildSideFlowJobBase,
    buildSmartAnswers,
    coveredAnswerPurposes,
    SideFlowJobBuildInput,
    SideFlowJobKind,
    warnOrphanAnswers,
} from './side-flow-job.base';

/**
 * Смарт, элемент которого ведёт сайд-очередь презентаций. Читаем из
 * реестра типов события, а не пишем строкой: связь «тип события ↔ смарт ↔
 * поток» обязана жить в одном месте.
 */
const PRESENTATION_SMART_KIND = findSmartKindByFlow(
    EnumEventSmartFlow.presentation,
);

/**
 * Джобы сайд-очереди презентаций — зеркало `buildZprFlowJobs`.
 *
 * Отчёт по презентации закрывает (или переносит) открытый элемент, план
 * презентации создаёт новый — оба могут случиться в одном отчёте
 * (отчитались и назначили следующую), тогда джобов два, и порядок
 * «сначала report, потом plan» обязателен: иначе новый элемент стал бы
 * «открытым» для собственного же отчёта.
 *
 * Спонтанная презентация (`isUnplannedPresentation`) тоже даёт report-джоб:
 * факт «презентация проведена» обязан фиксироваться всегда, даже когда
 * отчёт пришёл не по презентационной задаче.
 */
export function buildPresentationFlowJobs(
    input: SideFlowJobBuildInput,
): PresentationFlowJobData[] {
    const { ctx, questionnaire } = input;
    /*
     * Недозвон смарт не трогает (решение владельца 15.11.2026): задача
     * остаётся открытой, а report-джоб с исходом noresult закрывал элемент
     * в «Не состоялась».
     */
    if (ctx.isNoCall) return [];

    /*
     * Презентацию ОТМЕНИЛИ: по задаче-презентации отчитались результатом, но
     * сняли отметку «Презентация проведена», и фронт прислал отчёт звонком.
     * Сделка презентации уходит в «Не состоялась» (SalesPresentationDealService,
     * ветка отмены) — элемент смарта обязан уйти туда же, а не висеть в
     * «Запланирована» (garantservisvoronezh, сделка 129003, 02.12.2026).
     */
    const isCanceled = ctx.isPresentationCanceled && !ctx.isPresentationDone;

    // Отчёт «по презентации»: либо презентацию провели (в т.ч. спонтанно),
    // либо отчитались по презентационной задаче (перенос/срыв/отказ/отмена).
    const isPresentationReport =
        ctx.isPresentationDone ||
        ctx.reportEventType === 'presentation' ||
        isCanceled;
    const kinds: SideFlowJobKind[] = [];
    if (isPresentationReport) kinds.push('report');
    /*
     * Перенос (isExpired) — задача та же, элемент тот же: report-джоб
     * двинет его в «Перенос» (outcome moved), а plan-джоб создал бы
     * ВТОРОЙ открытый элемент, и pending-элемент утёк бы навсегда
     * вместе со счётчиком переносов (находка ревью).
     */
    const isMove = ctx.isExpired && isPresentationReport;
    if (!isMove && ctx.planEventType === 'presentation' && ctx.isPlanned) {
        kinds.push('plan');
    }

    /*
     * Исход считаем ЗДЕСЬ, а не только в теле джоба: по нему поток
     * выбирает ветку «перенос или закрытие», а от неё зависит, чьи
     * ответы анкеты элемент унесёт. Флаг `isMove` выше для этого не
     * годится: «перенос + отказ» даёт исход `fail`, элемент
     * закрывается и плановую анкету не принимает.
     *
     * СПОНТАННАЯ презентация — исключение: её исход НЕ выводится из флагов
     * отчёта. `isUnplannedPresentation` уже означает «презентация
     * состоялась» (гейт — `isPresentationDone`), а отчёт при этом пришёл
     * по ЧУЖОЙ задаче — по ней `resultStatus` может быть `NEW`/`NORESULT`
     * или отсутствовать вовсе, и общий вывод дал бы `noresult`: элемент
     * рождался бы сразу в «Не состоялась», хотя презентация прошла.
     *
     * Зеркало ветки 3 SalesPresentationDealService: unplanned pres-сделка
     * создаётся с `eventAction: done` жёстко, `isResult` там не участвует.
     * Отсюда и расхождение, которое ловили на портале: сделки презентаций
     * вставали правильно, а элементы смарта — в «Не состоялась».
     */
    const outcome = ctx.isUnplannedPresentation
        ? PRESENTATION_OUTCOME.done
        : isCanceled
          ? PRESENTATION_OUTCOME.noresult
          : derivePresentationOutcome(ctx);
    const answers = buildSmartAnswers(questionnaire, PRESENTATION_SMART_KIND);
    warnOrphanAnswers(
        'presentation-flow',
        ctx,
        answers,
        coveredAnswerPurposes(kinds, isPresentationMoveOutcome(outcome)),
    );
    /*
     * Отказ по клиенту закрывает ВСЕ его ещё открытые презентации — и
     * отказ кнопкой «Отказ» в шапке (отчёт без задачи), и отказ по задаче-
     * звонку: иначе презентации висели «Запланирована»/«Перенос» у клиента,
     * с которым работа закончена (garantservisvoronezh, 99805 и 126337,
     * 02.12.2026).
     */
    const closesClient = ctx.isFail;
    if (!kinds.length && !closesClient) return [];

    /*
     * Снимок анкеты. Приоритетный источник — ОТВЕТЫ ИЗ PAYLOAD этого
     * отчёта; лид и базовая сделка остаются фолбэком легаси-пути (старый
     * фронт шлёт анкету отдельным запросом и в payload положить ничего не
     * может). Ни одного лишнего вызова Bitrix ни на одном из путей:
     * payload уже в контексте, сущности уже загружены. Считается один раз
     * на оба джоба: он одинаков и для отчёта, и для плана.
     */
    const survey = buildPresentationSurveySnapshot({
        portal: ctx.portal,
        survey: ctx.presentationSurvey,
        lead: ctx.lead as Record<string, unknown> | null,
        baseDeal: ctx.currentBaseDeal as Record<string, unknown> | null,
    });
    const base = buildSideFlowJobBase(input, answers);

    const jobs: PresentationFlowJobData[] = kinds.map(
        kind =>
            ({
                ...base,
                kind,
                outcome,
                isSpontaneous: ctx.isUnplannedPresentation,
                isCanceled: kind === 'report' && isCanceled,
                /*
                 * ТМЦ-сделка: из привязок задачи (`currentTmcDeal`), иначе —
                 * найденная по обратной ссылке `UF_CRM_TO_PRESENTATION_SALES`
                 * с pres-сделки. Оба пути дают сделку воронки `tmc_base`;
                 * второй работает там, где задача к ТМЦ-сделке не привязана.
                 */
                tmcDealId:
                    Number(
                        ctx.currentTmcDeal?.ID ??
                            ctx.currentTmcFromPresentation?.ID,
                    ) || null,
                // Кто назначил презентацию (лидоген ≠ менеджер).
                planResponsibleId: ctx.planCreatedById || ctx.planResponsibleId,
                /*
                 * Причина отказа — только та, что менеджер ДЕЙСТВИТЕЛЬНО выбрал:
                 * геттер контекста отсекает дефолты селекта на нефинальных
                 * отчётах, иначе элемент получал бы «Не было времени» на каждой
                 * проведённой презентации.
                 */
                failReasonCode: ctx.failReasonCode,
                /*
                 * Снимок анкеты «5К»/«Хвост» лежит РЯДОМ с ответами портальной
                 * анкеты (`answers` в общей базе), а не вместо: у снимка ключ —
                 * код нашего реестра полей, у ответов — UF-имя произвольного
                 * поля портала. Слияние заставило бы один из ключей врать.
                 */
                survey,
                // Строки KPI/History своего назначения: элемент допишет в
                // их crm-поле ссылку на себя (T{hex}_{id}).
                kpiRows: input.kpiRowRefs?.[kind]?.length
                    ? input.kpiRowRefs[kind]
                    : undefined,
            }) satisfies PresentationFlowJobData,
    );

    /*
     * Закрытие — ПОСЛЕДНИМ джобом очереди: report-джоб этого же отчёта к его
     * началу уже закрыл свой элемент своим исходом (отказ, не состоялась),
     * а close видит только то, что осталось открытым. Без основной сделки
     * закрывать нечего: презентации клиента привязаны к ней.
     */
    if (closesClient && base.baseDealId) {
        jobs.push({
            ...base,
            // Ответы анкеты принадлежат отчёту и плану, не закрытию.
            answers: undefined,
            kind: 'close',
            outcome: PRESENTATION_OUTCOME.noresult,
            isSpontaneous: false,
            tmcDealId: null,
            planResponsibleId: ctx.planCreatedById || ctx.planResponsibleId,
            failReasonCode: ctx.failReasonCode,
            survey,
        } satisfies PresentationFlowJobData);
    }
    return jobs;
}
