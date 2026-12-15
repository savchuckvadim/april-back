/**
 * Телефония по часам — строка таблицы kpi_call_facts: МЕСТНЫЙ день и час
 * портала × сотрудник Битрикса. Только числа: ни номеров телефонов, ни
 * имён. Правила счёта — у свёртки (kpi-report-sales, day-store/calls).
 */

/** Счётчики часа сотрудника. */
export interface KpiCallCounts {
    /** Все звонки (любой тип и итог, длительность от 0). */
    callsAll: number;
    /** Звонки длиннее 30 с (строго больше). */
    calls30: number;
    calls60: number;
    calls180: number;
    calls300: number;
    calls600: number;
    /** Секунды входящих (CALL_TYPE 2, 3). */
    secondsIn: number;
    /** Секунды исходящих (CALL_TYPE 1, 4). */
    secondsOut: number;
    /** Эфир: звонки длиннее 0 с любого типа. */
    callsAnswered: number;
    /** Эфир: входящие длиннее 0 с (CALL_TYPE 2, 3). */
    callsIn: number;
    /** Эфир: исходящие длиннее 0 с (CALL_TYPE 1, 4). */
    callsOut: number;
    /** Эфир: секунды звонков всех типов. */
    secondsAll: number;
}

/** Строка часа: местный день `YYYY-MM-DD`, час 0–23, сотрудник. */
export interface KpiCallHourInput extends KpiCallCounts {
    day: string;
    hour: number;
    userId: number;
}

/** С какого места дочитка заменяет часы: день и час (включительно) и дальше. */
export interface KpiCallHourMark {
    day: string;
    hour: number;
}

/** Выборка сумм периода: портал, дни включительно, сотрудники. */
export interface KpiCallPeriodQuery {
    portalId: bigint;
    from: string;
    to: string;
    userIds: readonly number[];
}

/** Нулевые счётчики. */
export const emptyKpiCallCounts = (): KpiCallCounts => ({
    callsAll: 0,
    calls30: 0,
    calls60: 0,
    calls180: 0,
    calls300: 0,
    calls600: 0,
    secondsIn: 0,
    secondsOut: 0,
    callsAnswered: 0,
    callsIn: 0,
    callsOut: 0,
    secondsAll: 0,
});

/** Поля счётчиков в постоянном порядке (суммы, запись, сравнение). */
export const KPI_CALL_COUNT_FIELDS = [
    'callsAll',
    'calls30',
    'calls60',
    'calls180',
    'calls300',
    'calls600',
    'secondsIn',
    'secondsOut',
    'callsAnswered',
    'callsIn',
    'callsOut',
    'secondsAll',
] as const satisfies readonly (keyof KpiCallCounts)[];
