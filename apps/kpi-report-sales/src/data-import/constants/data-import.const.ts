/** Лимит размера загружаемого файла: 10 МБ (≈ 20 000 строк xlsx с запасом). */
export const DATA_IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Лимит строк данных в файле по умолчанию. Действующий лимит портала —
 * настройка kpi-sales `data_import_max_rows`.
 */
export const DATA_IMPORT_MAX_ROWS = 20_000;

/** Сколько компаний отдавать в предпросмотре для показа. */
export const DATA_IMPORT_PREVIEW_COMPANIES = 50;

/** Имя поля multipart с файлом. */
export const DATA_IMPORT_FILE_FIELD = 'file';

/** Префикс ключей сессий загрузки в Redis (версия — в префиксе). */
export const DATA_IMPORT_REDIS_PREFIX = 'data-import:v1' as const;

/** Сколько живёт загрузка: разбор файла, статус, итог проверки дублей. */
export const DATA_IMPORT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Разделы ключей сессии. */
export const DATA_IMPORT_REDIS_SECTIONS = {
    session: 'session',
    analysis: 'analysis',
    /** Предпросмотр файла без замечаний (они — в analysis): повторное открытие. */
    preview: 'preview',
    duplicates: 'duplicates',
    progress: 'progress',
    cancel: 'cancel',
    fingerprint: 'fingerprint',
    /** Записанные компании: hash ключ компании → что создано (этап 3). */
    written: 'written',
    /** Компании пачки в полёте: проверить по метке перед повтором. */
    inflight: 'inflight',
    /** Ход и итог записи/отката. */
    writeProgress: 'write-progress',
    writeSummary: 'write-summary',
    rollbackSummary: 'rollback-summary',
} as const;
export type DataImportRedisSection =
    (typeof DATA_IMPORT_REDIS_SECTIONS)[keyof typeof DATA_IMPORT_REDIS_SECTIONS];

/** Состояния загрузки. */
export const DATA_IMPORT_STATUSES = [
    'uploaded',
    'duplicates_queued',
    'duplicates_running',
    'duplicates_done',
    'duplicates_failed',
    'cancelled',
    'write_queued',
    'write_running',
    'write_done',
    'write_failed',
    'write_cancelled',
    'rollback_queued',
    'rollback_running',
    'rollback_done',
    'rollback_failed',
] as const;
export type DataImportStatus = (typeof DATA_IMPORT_STATUSES)[number];
export const DATA_IMPORT_STATUS = Object.freeze(
    Object.fromEntries(
        DATA_IMPORT_STATUSES.map(status => [status, status]),
    ) as {
        [Status in DataImportStatus]: Status;
    },
);

/** Статусы, при которых проверка дублей уже идёт или ждёт очереди. */
export const DATA_IMPORT_ACTIVE_STATUSES: readonly DataImportStatus[] = [
    DATA_IMPORT_STATUS.duplicates_queued,
    DATA_IMPORT_STATUS.duplicates_running,
];

/** Запись идёт или ждёт очереди — её можно остановить. */
export const DATA_IMPORT_WRITE_ACTIVE_STATUSES: readonly DataImportStatus[] = [
    DATA_IMPORT_STATUS.write_queued,
    DATA_IMPORT_STATUS.write_running,
];

/** Откат идёт или ждёт очереди. */
export const DATA_IMPORT_ROLLBACK_ACTIVE_STATUSES: readonly DataImportStatus[] =
    [DATA_IMPORT_STATUS.rollback_queued, DATA_IMPORT_STATUS.rollback_running];

/** С каких состояний можно запустить (продолжить) запись. */
export const DATA_IMPORT_WRITE_STARTABLE_STATUSES: readonly DataImportStatus[] =
    [
        DATA_IMPORT_STATUS.duplicates_done,
        DATA_IMPORT_STATUS.write_done,
        DATA_IMPORT_STATUS.write_failed,
        DATA_IMPORT_STATUS.write_cancelled,
        DATA_IMPORT_STATUS.rollback_done,
    ];

/** События WS проверки дублей. */
export const DATA_IMPORT_WS_EVENTS = {
    DUPLICATES_PROGRESS: 'data-import:duplicates:progress',
    DUPLICATES_DONE: 'data-import:duplicates:done',
    DUPLICATES_ERROR: 'data-import:duplicates:error',
    DUPLICATES_CANCELLED: 'data-import:duplicates:cancelled',
    WRITE_PROGRESS: 'data-import:write:progress',
    WRITE_DONE: 'data-import:write:done',
    WRITE_ERROR: 'data-import:write:error',
    WRITE_CANCELLED: 'data-import:write:cancelled',
    ROLLBACK_PROGRESS: 'data-import:rollback:progress',
    ROLLBACK_DONE: 'data-import:rollback:done',
    ROLLBACK_ERROR: 'data-import:rollback:error',
} as const;
export type DataImportWsEvent =
    (typeof DATA_IMPORT_WS_EVENTS)[keyof typeof DATA_IMPORT_WS_EVENTS];

/**
 * Комната портала: все загрузки портала видны всем его сотрудникам
 * (решение владельца). В событиях только номер загрузки, статус и счётчики.
 */
export const dataImportRoom = (domain: string): string =>
    `data-import:${domain.toLowerCase()}`;

/** Не чаще одного сохранения прогресса за столько мс (WS — на каждую пачку). */
export const DATA_IMPORT_PROGRESS_SAVE_MS = 5_000;

/** Слот портала занят — через сколько переложить задачу. */
export const DATA_IMPORT_SLOT_RETRY_DELAY_MS = 60_000;
/** Сколько раз перекладывать (≈ 4 часа ожидания). */
export const DATA_IMPORT_SLOT_MAX_RETRIES = 240;

/** jobId проверки дублей: повторный запуск той же загрузки не плодит задачи. */
export const dataImportDuplicatesJobId = (
    importId: string,
    attempt = 0,
): string =>
    attempt > 0
        ? `data-import:duplicates:${importId}:r${attempt}`
        : `data-import:duplicates:${importId}`;

/** jobId записи и отката (перекладки — с номером попытки). */
export const dataImportJobId = (
    kind: 'write' | 'rollback',
    importId: string,
    runId: string,
    attempt = 0,
): string =>
    `data-import:${kind}:${importId}:${runId}${attempt > 0 ? `:r${attempt}` : ''}`;

/** Сколько загрузок портала отдаёт список. */
export const DATA_IMPORT_LIST_LIMIT = 100;
/** Сколько ошибок и предупреждений хранить в итоге записи. */
export const DATA_IMPORT_SUMMARY_ITEMS_MAX = 500;

/** Параллельность воркера очереди на весь процесс (порталы — слотами). */
export const DATA_IMPORT_WORKER_CONCURRENCY_ENV = 'DATA_IMPORT_CONCURRENCY';
export const DATA_IMPORT_WORKER_CONCURRENCY_DEFAULT = 4;

/** Границы настроек бережности (значение вне границ поджимается). */
export const DATA_IMPORT_SETTING_LIMITS = {
    batchSize: { min: 1, max: 50 },
    pauseMs: { min: 0, max: 60_000 },
    maxParallel: { min: 1, max: 10 },
    maxRows: { min: 1, max: 100_000 },
} as const;
