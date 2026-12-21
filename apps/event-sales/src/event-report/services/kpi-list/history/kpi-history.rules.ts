import { PBX_SALES_KPI_LIST_FIELD_ITEM_CODES } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list-field.type';
import {
    EVENT_TYPE_TO_KPI_ITEM,
    isRefineMarkedName,
} from '../event-report-kpi-payload.builder';
import type { KpiHistoryRecord } from './kpi-history.types';

/**
 * Правила автоматических признаков по истории клиента в «ОП KPI»
 * (решения владельца 17.12.2026). Чистые функции: история уже прочитана,
 * отчёт ещё не записан.
 */

const ITEM = PBX_SALES_KPI_LIST_FIELD_ITEM_CODES;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Коды записей, по которым читается и судится история. */
export const KPI_HISTORY_CODES = {
    /** «Состоялся» — в т. ч. «Презентация состоялась» и итоги. */
    done: ITEM.event_action.done,
    plan: ITEM.event_action.plan,
    /** Доработка пишется в KPI общим «Звонком» (с пометкой в названии). */
    refineType: EVENT_TYPE_TO_KPI_ITEM.refine,
    decisionType: EVENT_TYPE_TO_KPI_ITEM.hot,
} as const;

/** Почему компания новая для менеджера (для журнала и тестов). */
export const KPI_NEW_CLIENT_REASON = {
    /** По компании нет ни одной записи «состоялся». */
    noRecords: 'no_records',
    /** Компания в отказе: статус компании или последняя запись — отказ. */
    refusal: 'refusal',
    /** Последнюю запись сделал другой сотрудник (передача клиента). */
    otherManager: 'other_manager',
    /** По компании никто не работал дольше настройки портала. */
    pause: 'pause',
} as const;
export type KpiNewClientReason =
    (typeof KPI_NEW_CLIENT_REASON)[keyof typeof KPI_NEW_CLIENT_REASON];

/** Порядок «новые первыми»: по дате события, при равенстве — по id. */
const compareLatest = (a: KpiHistoryRecord, b: KpiHistoryRecord): number => {
    if (a.at !== b.at) {
        if (a.at === null) return 1;
        if (b.at === null) return -1;
        return b.at - a.at;
    }
    return b.id - a.id;
};

/** Записи от новых к старым. */
export const latestFirst = (
    records: readonly KpiHistoryRecord[],
): KpiHistoryRecord[] => [...records].sort(compareLatest);

/** Запись «состоялся»: недозвоны, планы, переносы и документы — нет. */
export const isDoneRecord = (record: KpiHistoryRecord): boolean =>
    record.action === KPI_HISTORY_CODES.done;

export interface KpiNewClientInput {
    /** Записи «состоялся» по компании (новые первыми). */
    companyDone: readonly KpiHistoryRecord[];
    /** Свои записи «состоялся» менеджера по компании за последние N дней. */
    ownRecentDone: readonly KpiHistoryRecord[];
    /** Ответственный записей отчёта. */
    managerId: number;
    /** Момент отчёта, мс. */
    now: number;
    /**
     * Настройка портала N (taken_to_work_pause_days): своих записей за N
     * дней нет и никто не работал N дней. 0 — оба условия выключены.
     */
    pauseDays: number;
    /** Статус работы компании перед отчётом — «Отказ». */
    companyInRefusal: boolean;
}

/** Своя запись «состоялся» моложе N дней (N = 0 — не ограничивает). */
const hasOwnRecentDone = (input: KpiNewClientInput): boolean =>
    input.pauseDays > 0 &&
    [...input.companyDone, ...input.ownRecentDone].some(
        record =>
            isDoneRecord(record) &&
            record.responsibleId === input.managerId &&
            record.at !== null &&
            input.now - record.at < input.pauseDays * DAY_MS,
    );

/**
 * Компания новая для менеджера — причина; иначе null. Учитываются только
 * записи «состоялся». Отказ (статус компании «Отказ» или последняя запись —
 * отказная) — новая всегда, и у того же менеджера. Иначе — только если у
 * менеджера нет своих записей за последние N дней (N = 0 — не ограничивает),
 * и при этом: записей нет совсем; последнюю сделал другой сотрудник
 * (передача клиентов уволенного сменой ответственного, без ХО); по
 * компании никто не работал N дней и дольше.
 */
export function newClientReason(
    input: KpiNewClientInput,
): KpiNewClientReason | null {
    if (input.companyInRefusal) return KPI_NEW_CLIENT_REASON.refusal;
    const [last] = latestFirst(input.companyDone.filter(isDoneRecord));
    if (last?.workStatus === ITEM.op_work_status.op_status_fail) {
        return KPI_NEW_CLIENT_REASON.refusal;
    }
    if (hasOwnRecentDone(input)) return null;
    if (!last) return KPI_NEW_CLIENT_REASON.noRecords;
    if (last.responsibleId !== null && last.responsibleId !== input.managerId) {
        return KPI_NEW_CLIENT_REASON.otherManager;
    }
    if (
        input.pauseDays > 0 &&
        last.at !== null &&
        input.now - last.at >= input.pauseDays * DAY_MS
    ) {
        return KPI_NEW_CLIENT_REASON.pause;
    }
    return null;
}

/**
 * План «Доработка»: в KPI доработка пишется общим типом «Звонок», отличить
 * её можно только по пометке в названии — ровно той, что ставит отчёт.
 */
export const isRefinePlanRecord = (record: KpiHistoryRecord): boolean =>
    record.action === KPI_HISTORY_CODES.plan &&
    record.eventType === KPI_HISTORY_CODES.refineType &&
    isRefineMarkedName(record.title);

/** План «Звонок по решению» (тип KPI «Звонок по решению», действие «план»). */
export const isDecisionCallPlanRecord = (record: KpiHistoryRecord): boolean =>
    record.action === KPI_HISTORY_CODES.plan &&
    record.eventType === KPI_HISTORY_CODES.decisionType;

export interface KpiDecisionRoundInput {
    /** Планы «Звонок» / «Звонок по решению» по сделке (доработки — среди них). */
    dealPlans: readonly KpiHistoryRecord[];
    /** Свои планы «Звонок по решению» менеджера по сделке. */
    ownDecisionPlans: readonly KpiHistoryRecord[];
    managerId: number;
}

/**
 * Первый звонок по решению менеджера в этом заходе: своего плана «Звонок
 * по решению» по сделке нет либо после последнего из них по сделке была
 * «Доработка» (любого сотрудника). Откат в доработку открывает новый
 * заход; переданная сделка — у нового менеджера своих планов нет.
 */
export function isFirstDecisionCallInRound(
    input: KpiDecisionRoundInput,
): boolean {
    const [lastOwn] = latestFirst(
        [...input.dealPlans, ...input.ownDecisionPlans].filter(
            record =>
                isDecisionCallPlanRecord(record) &&
                record.responsibleId === input.managerId,
        ),
    );
    if (!lastOwn) return true;
    const [lastRefine] = latestFirst(
        input.dealPlans.filter(isRefinePlanRecord),
    );
    return lastRefine !== undefined && compareLatest(lastRefine, lastOwn) < 0;
}
