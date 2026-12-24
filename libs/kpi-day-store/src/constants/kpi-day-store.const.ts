/**
 * Константы хранилища показателей KPI по дням (таблицы kpi_event_facts,
 * kpi_call_facts и kpi_day_sync): источники и статусы загрузки дня, пределы записи и
 * админ-ручек. Никаких строк руками в остальном коде (правило pbx-typing):
 * runtime-массивы as const переиспользуются в @IsIn и Swagger enum.
 */

/** Источник строки состояния дня (колонка kpi_day_sync.source). */
export const KPI_DAY_SYNC_SOURCE = {
    /** Записи списка «ОП KPI» (kpi_event_facts). */
    events: 'events',
    /** Телефония по часам (kpi_call_facts): полная загрузка дня. */
    calls: 'calls',
    /** Задачи (просрочки) — следующий этап. */
    tasks: 'tasks',
    /**
     * Курсор дочитки: момент начала каждой успешной дочитки (строка на
     * местный «сегодня»). Полные загрузки дней его не двигают.
     */
    topup: 'topup',
    /**
     * Неудачная или неполная дочитка: отдельной строкой, чтобы не затирать
     * удачную строку `topup` того же дня (курсор не откатывается).
     */
    topupError: 'topup_error',
    /**
     * Курсор дочитки телефонии: момент начала каждой удачной дочитки часов
     * (строка на местный «сегодня»). Полные загрузки дней его не двигают.
     */
    callsTopup: 'calls_topup',
    /** Неудачная дочитка телефонии — отдельной строкой (курсор не откатывается). */
    callsTopupError: 'calls_topup_error',
    /**
     * Запись дня в Google-таблицу клиента (@lib/kpi-sheet): строк
     * записано, когда, ошибка; итог записи — в JSON check_result
     * (`sheetWrite`). Хранилище эти строки не читает.
     */
    sheet: 'sheet',
} as const;
export type KpiDaySyncSource =
    (typeof KPI_DAY_SYNC_SOURCE)[keyof typeof KPI_DAY_SYNC_SOURCE];

/** Статус загрузки дня (колонка kpi_day_sync.status). */
export const KPI_DAY_SYNC_STATUS = {
    ok: 'ok',
    error: 'error',
} as const;
export type KpiDaySyncStatus =
    (typeof KPI_DAY_SYNC_STATUS)[keyof typeof KPI_DAY_SYNC_STATUS];

/** Статус дня в ответе админки: загружен, ошибка или ещё не загружался. */
export const KPI_DAY_VIEW_STATUS = {
    ...KPI_DAY_SYNC_STATUS,
    missing: 'missing',
} as const;
export type KpiDayViewStatus =
    (typeof KPI_DAY_VIEW_STATUS)[keyof typeof KPI_DAY_VIEW_STATUS];
/** Runtime-массив статусов — для Swagger enum. */
export const KPI_DAY_VIEW_STATUSES: readonly KpiDayViewStatus[] =
    Object.values(KPI_DAY_VIEW_STATUS);

/** Сколько строк пишется одной командой (параметры запроса MySQL ограничены). */
export const KPI_CALL_FACT_WRITE_CHUNK = 1_000;

/** Сколько строк пишется одной командой (параметры запроса MySQL ограничены). */
export const KPI_EVENT_FACT_WRITE_CHUNK = 1_000;

/** Таймаут транзакции записи дня: у gsirk — до тысячи строк в рабочий день. */
export const KPI_EVENT_FACT_TX_TIMEOUT_MS = 60_000;

/** Сколько ждать соединения под транзакцию записи дня. */
export const KPI_EVENT_FACT_TX_MAX_WAIT_MS = 10_000;

/** Предел длины текста ошибки дня (колонка TEXT, но журнал читают люди). */
export const KPI_DAY_SYNC_ERROR_LIMIT = 2_000;

/** Годы, которые принимают ручки хранилища (дальше — опечатка). */
export const KPI_DAY_STORE_MIN_YEAR = 2020;
export const KPI_DAY_STORE_MAX_YEAR = 2100;

/** Предел диапазона ручки состояния — чуть больше года. */
export const KPI_DAY_STORE_STATUS_MAX_DAYS = 400;

/** Предел диапазона загрузки истории и перечитки — не заливать очередь. */
export const KPI_DAY_STORE_JOBS_MAX_MONTHS = 24;
