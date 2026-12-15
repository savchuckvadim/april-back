/**
 * Что случилось с запросом, когда связь с базой подвела.
 *
 * От этого зависит, можно ли запрос повторить:
 * - база ответила отказом — запрос точно не выполнен, повтор безопасен всегда;
 * - связь оборвалась — выполнился ли запрос, неизвестно: чтение повторить можно,
 *   запись нет (иначе возможна вторая такая же запись).
 *
 * Список собран из двух источников: исходники движка Prisma 6.16 и справочник ошибок
 * MySQL 8.4 (какие ошибки бывают и что они значат) и замеры в лаборатории infra/ha/lab
 * (в каком виде Prisma их отдаёт и оказалась ли запись в базе).
 */
export const DB_FAILURE = {
    /** База ответила отказом: запрос точно не выполнен */
    NOT_APPLIED: 'not-applied',
    /** Связь оборвалась: выполнился ли запрос — неизвестно */
    UNKNOWN_OUTCOME: 'unknown-outcome',
    /** Не обрыв связи (ошибка данных, запроса и т.п.) — повторять нечего */
    OTHER: 'other',
} as const;

export type DbFailure = (typeof DB_FAILURE)[keyof typeof DB_FAILURE];

/**
 * P1001 «база недоступна» и P1017 «сервер закрыл соединение».
 *
 * P1001 — не только «не удалось подключиться»: движок Prisma ставит его на любую
 * сетевую ошибку, включая сброс уже открытого соединения посреди запроса. Замер
 * 15.12.2026: запись, выполненная перед таким сбросом, при повторе дала дубль.
 * Поэтому оба кода — «исход неизвестен».
 */
const UNKNOWN_OUTCOME_CODES: ReadonlySet<string> = new Set(['P1001', 'P1017']);

/**
 * Ошибки, которые прислал сам сервер (у Prisma для них нет своего кода).
 * Одну и ту же ошибку Prisma оформляет двояко: у сырых запросов —
 * «ERROR HY000 (1290): …», у запросов моделей — «MysqlError { code: 1290, … }».
 * Шаблоны — по точному формату ошибки сервера, чтобы не совпасть с данными в тексте.
 */
const NOT_APPLIED_PATTERNS: readonly RegExp[] = [
    // 2003 — MySQL Router не принял подключение: в кластере сейчас нет главного узла
    /ERROR HY000 \(2003\): Can't connect to/,
    /MysqlError \{ code: 2003, message: "Can't connect to/,
    // 1290 — узел принимает только чтение: бывший главный после смены главного
    /ERROR HY000 \(1290\): The MySQL server is running with the --(super-)?read-only option/,
    /MysqlError \{ code: 1290, message: "The MySQL server is running with the --(super-)?read-only option/,
    // 3101 — группа откатила транзакцию при фиксации (по справочнику MySQL; в лаборатории не встречалась)
    /ERROR 40000 \(3101\): Plugin instructed the server to rollback/,
    /MysqlError \{ code: 3101, message: "Plugin instructed the server to rollback/,
];

/** 2006 и 2013 — «сервер ушёл» и «связь потеряна во время запроса». */
const UNKNOWN_OUTCOME_PATTERNS: readonly RegExp[] = [
    /Can't reach database server/,
    /Server has closed the connection/,
    /ERROR HY000 \((2006|2013)\): /,
    /MysqlError \{ code: (2006|2013), /,
];

function readString(error: object, key: string): string | undefined {
    const value: unknown = Reflect.get(error, key);
    return typeof value === 'string' ? value : undefined;
}

export function classifyDbFailure(error: unknown): DbFailure {
    if (typeof error !== 'object' || error === null) return DB_FAILURE.OTHER;

    // Запросы несут код в code, ошибки подключения — в errorCode
    const code = readString(error, 'code') ?? readString(error, 'errorCode');
    if (code && UNKNOWN_OUTCOME_CODES.has(code)) {
        return DB_FAILURE.UNKNOWN_OUTCOME;
    }

    const message = readString(error, 'message') ?? '';
    if (NOT_APPLIED_PATTERNS.some(pattern => pattern.test(message))) {
        return DB_FAILURE.NOT_APPLIED;
    }
    if (UNKNOWN_OUTCOME_PATTERNS.some(pattern => pattern.test(message))) {
        return DB_FAILURE.UNKNOWN_OUTCOME;
    }
    return DB_FAILURE.OTHER;
}
