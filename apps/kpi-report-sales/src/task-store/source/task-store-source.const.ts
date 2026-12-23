/**
 * Потребители хранилища задач (задача 5, часть C): когда базе можно
 * верить, кто спрашивает (строки журнала), откуда взято число. Никаких
 * чисел и строк руками в остальном коде источника.
 */

/** Полная перечитка старше 8 суток — базе не верим (ночью раз в неделю полная). */
export const KPI_TASK_STORE_FULL_TRUST_MS = 8 * 24 * 60 * 60 * 1000;

/**
 * База старше 2 минут — перед счётом короткая дочитка на входе (человек
 * ждёт не дольше 15 с, см. KPI_TASK_STORE_ENTRY_WAIT_MS).
 */
export const KPI_TASK_STORE_FRESH_MS = 2 * 60 * 1000;

/**
 * Дочитка на входе не удалась — база ещё годится, если не старше
 * max(2 × интервал дочитки, 30 минут); иначе — прежний путь через Битрикс.
 */
export const KPI_TASK_STORE_STALE_FLOOR_MS = 30 * 60 * 1000;
export const KPI_TASK_STORE_STALE_INTERVALS = 2;

/** Нужна ли короткая дочитка перед счётом. */
export const KPI_TASK_STORE_REFRESH = {
    /** База старше 2 минут — дочитать (отчёт и дайджест у человека). */
    auto: 'auto',
    /** «Пересчитать» и снимок листа Google — дочитать всегда. */
    force: 'force',
    /** Фон (готовая копия дайджеста): без дочитки, только предел свежести. */
    none: 'none',
} as const;
export type KpiTaskStoreRefresh =
    (typeof KPI_TASK_STORE_REFRESH)[keyof typeof KPI_TASK_STORE_REFRESH];

/** Кто считает — словами для строк журнала. */
export const KPI_TASK_STORE_CONSUMER = {
    reportOverdue: 'отчёт «Просрочено (задачи)»',
    digestOverdue: 'дайджест «просрочено сейчас»',
    digestTasks: 'дайджест: задачи дня',
    sheetOverdue: 'лист Google «Просрочено на конец дня»',
} as const;
export type KpiTaskStoreConsumer =
    (typeof KPI_TASK_STORE_CONSUMER)[keyof typeof KPI_TASK_STORE_CONSUMER];

/** Откуда взято отданное число. */
export const KPI_TASK_STORE_VALUE_SOURCE = {
    store: 'база',
    bitrix: 'Битрикс',
} as const;
export type KpiTaskStoreValueSource =
    (typeof KPI_TASK_STORE_VALUE_SOURCE)[keyof typeof KPI_TASK_STORE_VALUE_SOURCE];

/** Сколько расхождений показывать в строке сверки (задачи — номерами). */
export const KPI_TASK_STORE_CHECK_SAMPLE_IDS = 3;
