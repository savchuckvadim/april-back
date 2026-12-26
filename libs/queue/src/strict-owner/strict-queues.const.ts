import { QueueNames } from '../constants/queue-names.enum';

/**
 * Строгие очереди: на нескольких серверах их разбирает ровно один процесс.
 *
 * Обработчики этих очередей верны только потому, что задачи идут строго по
 * одной. На одном сервере это даёт сам Bull (один воркер), на трёх — нет:
 * появились бы дубли в Битриксе или перепутанный порядок шагов. Обработчики
 * не меняем — владельца очереди держит ключ в Redis (StrictQueueLease).
 */

/** Флаг: 'true' — включено. Пусто — очереди работают как раньше, на каждом процессе. */
export const STRICT_QUEUE_OWNER_ENV = 'STRICT_QUEUE_OWNER';

export const isStrictQueueOwnerEnabled = (): boolean =>
    process.env[STRICT_QUEUE_OWNER_ENV] === 'true';

/** Строгая очередь → почему её нельзя разбирать на двух серверах сразу. */
const STRICT_QUEUE_REASONS = {
    [QueueNames.EVENT_SALES_COLD_CALL]:
        'холодный старт v1 создаёт сделки без замка',
    [QueueNames.EVENT_SALES_ZPR_FLOW]:
        'порядок «закрыть прошлый элемент, потом создать новый»',
    [QueueNames.EVENT_SALES_PRESENTATION_FLOW]:
        'порядок «закрыть прошлый элемент, потом создать новый»',
    [QueueNames.SERVICE_CALL_EVENT]:
        'ищет элемент месяца и создаёт, если не нашёл',
    [QueueNames.SERVICE_GENERATE_ACTS]:
        'создаёт акты без ключа от повторного создания',
    [QueueNames.SERVICE_DEALS_ORDER]: 'рассылает предупреждения по сделкам',
    [QueueNames.SERVICE_ORK_TASKS]:
        'создаёт задачи ОРК без ключа от повторного создания',
    [QueueNames.ONEC_PAYMENTS]:
        'читает прошлую раскладку оплаты до того, как взять замок',
    [QueueNames.ZAKUPKI_OFFER]: 'номер КП — число уже созданных файлов',
} as const satisfies Partial<Record<QueueNames, string>>;

export const STRICT_QUEUES = Object.keys(
    STRICT_QUEUE_REASONS,
) as (keyof typeof STRICT_QUEUE_REASONS)[];

/** Ключ владельца очереди в Redis. */
export const strictQueueOwnerKey = (queue: string): string =>
    `strict-queue-owner:${queue}`;

export interface StrictQueueTimings {
    /** Срок ключа: столько очередь ждёт нового владельца, если прежний умер. */
    readonly ttlMs: number;
    /** Как часто владелец продлевает ключ. */
    readonly renewEveryMs: number;
    /** За сколько до истечения ключа владелец сам перестаёт брать задачи. */
    readonly safetyMarginMs: number;
    /** Как часто пробовать взять очередь (и повторять сорванное продление). */
    readonly retryEveryMs: number;
    /** Случайная добавка к повтору: серверы не стучатся в одну секунду. */
    readonly retryJitterMs: number;
    /** Сколько ждать ответа Redis: на оборванной связи ioredis ждёт минутами. */
    readonly commandTimeoutMs: number;
    /** Как часто новый владелец проверяет, закончилась ли задача прежнего. */
    readonly takeoverRetryMs: number;
    /** Сколько ждать текущую задачу при остановке (Docker даёт процессу 10 с). */
    readonly shutdownWaitMs: number;
}

export const STRICT_QUEUE_TIMINGS: StrictQueueTimings = {
    ttlMs: 30_000,
    renewEveryMs: 10_000,
    safetyMarginMs: 5_000,
    retryEveryMs: 5_000,
    retryJitterMs: 1_000,
    commandTimeoutMs: 3_000,
    takeoverRetryMs: 1_000,
    shutdownWaitMs: 5_000,
};

/** Столько неответов Redis подряд — и соединения очереди поднимаются заново. */
export const STRICT_QUEUE_RECONNECT_AFTER = 3;
