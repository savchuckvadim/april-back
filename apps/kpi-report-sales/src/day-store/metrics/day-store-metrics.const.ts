/** Имена метрик хранилища показателей по дням. */
export const DAY_STORE_METRIC = {
    gateTotal: 'kpi_day_store_gate_total',
    gateSeconds: 'kpi_day_store_gate_seconds',
    topUpSeconds: 'kpi_day_store_top_up_seconds',
} as const;

/** Чем кончились ворота: числа из хранилища или из Битрикса. */
export const DAY_STORE_GATE_DECISION = {
    store: 'store',
    bitrix: 'bitrix',
} as const;
export type DayStoreGateDecision =
    (typeof DAY_STORE_GATE_DECISION)[keyof typeof DAY_STORE_GATE_DECISION];

/** Почему ворота так решили — код для метрики; подробности — в журнале. */
export const DAY_STORE_GATE_REASON = {
    /** Верим сразу: свежая дочитка уже была или не нужна. */
    ready: 'ready',
    /** Верим, дождавшись дочитки. */
    toppedUp: 'topped_up',
    /** События из хранилища, «К исполнению» — из Битрикса: нет дней до периода. */
    historyNotReady: 'history_not_ready',
    /** Дни периода не загружены или загружены до своего конца. */
    daysMissing: 'days_missing',
    /** Среди неготовых дней периода есть упавшая загрузка. */
    daysError: 'days_error',
    /** Дочитка не успела за срок ожидания. */
    waitExpired: 'wait_expired',
    /** Дочитка не удалась (сейчас или меньше 5 минут назад). */
    topUpFailed: 'top_up_failed',
    /** Хранилище пишет долгая работа: история, ночная перечитка. */
    busy: 'busy',
    /** Идёт перечитка периода по «Пересчитать». */
    rereading: 'rereading',
    /** Сам отчёт — «Пересчитать»: ворота не спрашивали. */
    force: 'force',
    /** Сбой пути хранилища: база, замок. */
    storeError: 'store_error',
} as const;
export type DayStoreGateReason =
    (typeof DAY_STORE_GATE_REASON)[keyof typeof DAY_STORE_GATE_REASON];

/** Причины, с которыми числа взяты из хранилища; остальные — из Битрикса. */
const STORE_REASONS: ReadonlySet<DayStoreGateReason> = new Set([
    DAY_STORE_GATE_REASON.ready,
    DAY_STORE_GATE_REASON.toppedUp,
    DAY_STORE_GATE_REASON.historyNotReady,
]);

/** Решение ворот по причине. */
export const gateDecisionOf = (
    reason: DayStoreGateReason,
): DayStoreGateDecision =>
    STORE_REASONS.has(reason)
        ? DAY_STORE_GATE_DECISION.store
        : DAY_STORE_GATE_DECISION.bitrix;

/** Кто запустил дочитку записей (присоединившиеся к идущей — не в счёт). */
export const DAY_STORE_TOP_UP_TRIGGER = {
    schedule: 'schedule',
    /** Открытие приложения. */
    entry: 'entry',
    /** Ворота отчёта: ждёт её или освежает в фоне. */
    report: 'report',
    /** Запись в Google-таблицу. */
    sheet: 'sheet',
    nightly: 'nightly',
    /** Сверка хранилища с отчётом. */
    check: 'check',
} as const;
export type DayStoreTopUpTrigger =
    (typeof DAY_STORE_TOP_UP_TRIGGER)[keyof typeof DAY_STORE_TOP_UP_TRIGGER];

/** Чем кончилась дочитка. */
export const DAY_STORE_TOP_UP_OUTCOME = {
    ok: 'ok',
    error: 'error',
    /** Порции кончились: остаток — в следующий запуск. */
    partial: 'partial',
} as const;
export type DayStoreTopUpOutcome =
    (typeof DAY_STORE_TOP_UP_OUTCOME)[keyof typeof DAY_STORE_TOP_UP_OUTCOME];

/** Дочитка: обычная — секунды, после простоя — минуты. */
export const DAY_STORE_TOP_UP_BUCKETS = [2, 10, 30, 60, 180, 600];

/**
 * Сочетаний «портал × вид × причина» и «портал × кто × итог»: 8–10 порталов
 * с включённым хранилищем. Не влезло — портал `other`.
 */
export const DAY_STORE_GATE_COMBINATIONS_MAX = 200;
export const DAY_STORE_TOP_UP_COMBINATIONS_MAX = 40;
