/**
 * Запросы пережидают обрыв связи с базой (отказоустойчивая схема, infra/ha).
 *
 * Когда главный узел базы падает, новый выбирается около 9 секунд. Всё это время
 * запросы получают ошибку связи. Вместо ошибки чтение ждёт и повторяется, а запись
 * ждёт базу и только потом отправляется — человек видит задержку, а не сбой.
 * Одно место на весь проект: расширение клиента Prisma (db-retry.extension.ts),
 * подключается в PrismaService.
 */

/** Флаг: 'true' — включено. Пусто — запросы работают как раньше, без повторов. */
export const DB_RETRY_ENV = 'DB_RETRY';

/** Сколько всего ждать базу, мс. */
export const DB_RETRY_MAX_WAIT_MS_ENV = 'DB_RETRY_MAX_WAIT_MS';

/** По умолчанию 20 с: смена главного узла занимает ~9 с, запас — вдвое. */
export const DB_RETRY_DEFAULT_MAX_WAIT_MS = 20_000;

/** Паузы между попытками: 200 → 400 → 800 → 1000 мс и дальше по 1000. */
export const DB_RETRY_FIRST_DELAY_MS = 200;
export const DB_RETRY_MAX_DELAY_MS = 1000;

/** Как часто ждущая запись смотрит, не вернулась ли база, мс. */
export const DB_RETRY_GATE_POLL_MS = 100;

/** Разброс паузы ±20 %, чтобы после восстановления запросы не пришли в один миг. */
export const DB_RETRY_JITTER = 0.2;

export const isDbRetryEnabled = (): boolean =>
    process.env[DB_RETRY_ENV] === 'true';

export const resolveDbRetryMaxWaitMs = (
    raw: string | undefined = process.env[DB_RETRY_MAX_WAIT_MS_ENV],
): number => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0
        ? parsed
        : DB_RETRY_DEFAULT_MAX_WAIT_MS;
};
