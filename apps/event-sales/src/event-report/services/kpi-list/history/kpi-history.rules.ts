import { PBX_SALES_KPI_LIST_FIELD_ITEM_CODES } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list-field.type';
import {
    EVENT_REPORT_EVENT_TYPE,
    eventTypeName,
} from '../../../types/event-report.event-codes';
import { EVENT_TYPE_TO_KPI_ITEM } from '../event-report-kpi-payload.builder';
import type { KpiHistoryRecord } from './kpi-history.types';

/**
 * Правила автоматических признаков по истории клиента в «ОП KPI»
 * (решения владельца 17.12.2026). Чистые функции: история уже прочитана,
 * отчёт ещё не записан.
 */

const ITEM = PBX_SALES_KPI_LIST_FIELD_ITEM_CODES;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Почему компания новая для менеджера (для журнала и тестов). */
export const KPI_NEW_CLIENT_REASON = {
    /** По компании нет ни одной записи KPI. */
    noRecords: 'no_records',
    /** Компания в отказе: статус компании или последняя запись — отказ. */
    refusal: 'refusal',
    /** Последнюю запись сделал другой сотрудник (передача клиента). */
    otherManager: 'other_manager',
    /** Записей не было дольше настройки портала. */
    pause: 'pause',
} as const;
export type KpiNewClientReason =
    (typeof KPI_NEW_CLIENT_REASON)[keyof typeof KPI_NEW_CLIENT_REASON];

/** Записи от новых к старым: по дате события, при равенстве — по id. */
export const latestFirst = (
    records: readonly KpiHistoryRecord[],
): KpiHistoryRecord[] =>
    [...records].sort((a, b) => {
        if (a.at !== b.at) {
            if (a.at === null) return 1;
            if (b.at === null) return -1;
            return b.at - a.at;
        }
        return b.id - a.id;
    });

export interface KpiNewClientInput {
    /** Записи KPI по привязке компании. */
    records: readonly KpiHistoryRecord[];
    /** Ответственный записей отчёта. */
    managerId: number;
    /** Момент отчёта, мс. */
    now: number;
    /** Настройка портала: дней без записей; 0 — правило выключено. */
    pauseDays: number;
    /** Статус работы компании перед отчётом — «Отказ». */
    companyInRefusal: boolean;
}

/**
 * Компания новая для менеджера — причина; иначе null. Новая, если: по ней
 * нет записей KPI; она в отказе (статус компании «Отказ» или последняя
 * запись — отказная); последнюю запись сделал другой сотрудник (так видна
 * передача клиентов уволенного сменой ответственного, без ХО); записей не
 * было `pauseDays` дней и дольше.
 */
export function newClientReason(
    input: KpiNewClientInput,
): KpiNewClientReason | null {
    if (input.companyInRefusal) return KPI_NEW_CLIENT_REASON.refusal;
    const [last] = latestFirst(input.records);
    if (!last) return KPI_NEW_CLIENT_REASON.noRecords;
    if (last.workStatus === ITEM.op_work_status.op_status_fail) {
        return KPI_NEW_CLIENT_REASON.refusal;
    }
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

/** Название записи с пометкой доработки (см. withRefineMark билдера). */
const REFINE_TITLE = eventTypeName(
    EVENT_REPORT_EVENT_TYPE.refine,
).toLowerCase();

/**
 * План «Доработка»: в KPI доработка пишется общим типом «Звонок», отличить
 * её можно только по пометке в названии записи («Доработка: …»).
 */
export const isRefinePlanRecord = (record: KpiHistoryRecord): boolean =>
    record.action === ITEM.event_action.plan &&
    record.eventType === EVENT_TYPE_TO_KPI_ITEM.refine &&
    record.title.trim().toLowerCase().startsWith(REFINE_TITLE);

/** План «Звонок по решению» (тип KPI «Звонок по решению», действие «план»). */
export const isDecisionCallPlanRecord = (record: KpiHistoryRecord): boolean =>
    record.action === ITEM.event_action.plan &&
    record.eventType === EVENT_TYPE_TO_KPI_ITEM.hot;

/**
 * Первый звонок по решению менеджера в этом заходе: с последнего плана
 * «Доработка» по сделке (любого сотрудника; не было — с начала истории)
 * этот менеджер звонок по решению не назначал. Откат в доработку открывает
 * новый заход; переданная сделка — у нового менеджера своих планов нет.
 */
export function isFirstDecisionCallInRound(
    records: readonly KpiHistoryRecord[],
    managerId: number,
): boolean {
    for (const record of latestFirst(records)) {
        if (isRefinePlanRecord(record)) return true;
        if (
            isDecisionCallPlanRecord(record) &&
            record.responsibleId === managerId
        ) {
            return false;
        }
    }
    return true;
}
