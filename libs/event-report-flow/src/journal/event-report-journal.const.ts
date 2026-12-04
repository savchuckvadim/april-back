/**
 * Сколько хранится журнал отчёта — 3 дня с последнего события по отчёту
 * (приём, итог, повтор). Решение владельца 04.12.2026 после
 * garantservisvoronezh, задача 828507: отчёт пропал, а данных для ручного
 * восстановления в журнале сервера почти не было. Трёх дней хватает, чтобы
 * разобрать сбой с пятницы в понедельник. Статус операции живёт отдельно
 * и час (EVENT_FLOW_STATUS_TTL_SECONDS).
 */
export const EVENT_REPORT_JOURNAL_TTL_SECONDS = 3 * 24 * 60 * 60;

/** Та же выдержка в мс — для обрезки индекса упавших по времени падения. */
export const EVENT_REPORT_JOURNAL_TTL_MS =
    EVENT_REPORT_JOURNAL_TTL_SECONDS * 1000;

/** Потолок повторов в записи: журнал не растёт от бесконечных нажатий. */
export const EVENT_REPORT_JOURNAL_MAX_RETRIES = 20;

/** Потолок строк списка «Отчёты с ошибкой» за один запрос. */
export const EVENT_REPORT_JOURNAL_LIST_LIMIT = 200;

const PREFIX = 'event-report-journal';

/** Запись отчёта. */
export const journalEntryKey = (domain: string, operationId: string): string =>
    `${PREFIX}:entry:${domain}:${operationId}`;

/** Индекс упавших отчётов портала: sorted set, балл — время падения (мс). */
export const journalFailedKey = (domain: string): string =>
    `${PREFIX}:failed:${domain}`;

/** Порталы, у которых есть упавшие отчёты: балл — время последнего падения. */
export const JOURNAL_FAILED_DOMAINS_KEY = `${PREFIX}:failed-domains`;
