import type {
    EventActionCode,
    EventTypeCode,
    OpWorkStatusCode,
} from '../../../types/event-report.event-codes';

/**
 * Запись списка «ОП KPI» по клиенту — ровно то, что нужно правилам
 * автоматических признаков «Взят в работу» и «На решение» (решения
 * владельца 17.12.2026). Коды — пунктов списка KPI, не карточки.
 */
export interface KpiHistoryRecord {
    id: number;
    /** Ответственный записи (поле «Ответственный»); не задан — null. */
    responsibleId: number | null;
    /** Момент события (поле «Дата»), мс; не разобрался — null. */
    at: number | null;
    eventType: EventTypeCode | null;
    action: EventActionCode | null;
    /** Статус работы на момент записи (поле «Статус работы» списка). */
    workStatus: OpWorkStatusCode | null;
    /** Название записи: у доработки — с пометкой «Доработка». */
    title: string;
}

/** Записи одной команды истории; null — не запрашивалась или не прочиталась. */
export type KpiHistoryRows = readonly KpiHistoryRecord[] | null;

/**
 * История клиента в «ОП KPI» перед записью отчёта — четыре точные выборки
 * одной пачкой (новые первыми). null у выборки — не запрашивалась или не
 * прочиталась (тогда признак по ней не ставится).
 */
export interface KpiClientHistory {
    /** Записи «состоялся» по компании. */
    companyDone: KpiHistoryRows;
    /** Свои записи «состоялся» менеджера по компании за последние N дней. */
    ownRecentDone: KpiHistoryRows;
    /** Планы «Звонок» и «Звонок по решению» по сделке — для доработок. */
    dealPlans: KpiHistoryRows;
    /** Свои планы «Звонок по решению» менеджера по сделке. */
    ownDecisionPlans: KpiHistoryRows;
}

/** Ничего не запрашивалось. */
export const NO_KPI_CLIENT_HISTORY: KpiClientHistory = {
    companyDone: null,
    ownRecentDone: null,
    dealPlans: null,
    ownDecisionPlans: null,
};

/**
 * Автоматические признаки, решённые по истории клиента до записи отчёта:
 * «Взят в работу» на записи «состоялся» и «На решение» на записи плана.
 */
export interface EventReportKpiHistorySigns {
    /** Компания новая для менеджера (отказ, передача, давно без работы). */
    takenToWork: boolean;
    /** Первый звонок по решению менеджера по сделке после её доработки. */
    sentToDecision: boolean;
}

export const NO_KPI_HISTORY_SIGNS: EventReportKpiHistorySigns = {
    takenToWork: false,
    sentToDecision: false,
};
