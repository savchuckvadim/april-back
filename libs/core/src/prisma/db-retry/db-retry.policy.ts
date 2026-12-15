import { isDbRetryBypassed } from './db-retry-bypass';
import { DB_FAILURE } from './db-failure.util';
import { DbRetryDeps, DbRetryRule, runWithDbRetry } from './run-with-db-retry';

/**
 * Что и когда можно повторять.
 *
 * - Чтение повторяем при любой ошибке связи: второй раз прочитать безопасно.
 * - Запись повторяем, только если база сама ответила отказом (запрос точно не
 *   выполнен). После обрыва связи — нет: выполнилась ли она, неизвестно. Зато пока
 *   идёт сбой, запись не отправляется вовсе, а ждёт базу (db-outage-gate.ts).
 *   Сырые запросы ($queryRaw) считаем записями: что внутри, неизвестно.
 * - Запросы внутри транзакции по одному не повторяем: транзакция привязана к
 *   соединению и с его обрывом потеряна целиком.
 * - Транзакцию повторяем целиком, пока в базе точно ничего не произошло.
 */

const READ_OPERATIONS: ReadonlySet<string> = new Set([
    'findUnique',
    'findUniqueOrThrow',
    'findFirst',
    'findFirstOrThrow',
    'findMany',
    'count',
    'aggregate',
    'groupBy',
]);

export const isReadOperation = (operation: string): boolean =>
    READ_OPERATIONS.has(operation);

/** Чтение: повтор при любой ошибке связи. */
const READ_RULE: DbRetryRule = { canRetry: () => true };

/** Запись: во время сбоя ждёт базу; повтор — только после отказа самой базы. */
const WRITE_RULE: DbRetryRule = {
    canRetry: failure => failure === DB_FAILURE.NOT_APPLIED,
    holdDuringOutage: true,
};

/** Запрос идёт внутри транзакции: Prisma передаёт её во внутренних параметрах вызова. */
export function isInsideTransaction(params: object): boolean {
    const internal: unknown = Reflect.get(params, '__internalParams');
    return (
        typeof internal === 'object' &&
        internal !== null &&
        Reflect.get(internal, 'transaction') !== undefined
    );
}

export interface DbQueryCall<A, R> {
    operation: string;
    args: A;
    query: (args: A) => Promise<R>;
}

/** Один запрос вне транзакции. */
export function retryQuery<A, R>(
    call: DbQueryCall<A, R>,
    deps: DbRetryDeps,
): Promise<R> {
    const { operation, args, query } = call;
    if (isInsideTransaction(call) || isDbRetryBypassed()) return query(args);
    return runWithDbRetry(
        () => query(args),
        isReadOperation(operation) ? READ_RULE : WRITE_RULE,
        deps,
    );
}

export type TransactionStarter = (
    work: unknown,
    ...options: unknown[]
) => Promise<unknown>;

/** Транзакция целиком: start — исходный $transaction клиента. */
export function retryTransaction(
    start: TransactionStarter,
    args: readonly unknown[],
    deps: DbRetryDeps,
): Promise<unknown> {
    const [work, ...options] = args;
    if (isDbRetryBypassed()) return start(work, ...options);

    if (typeof work !== 'function') {
        // Пачка запросов одной транзакцией — как одна запись: отказ базы
        // откатывает её целиком, обрыв связи оставляет исход неизвестным
        return runWithDbRetry(() => start(work, ...options), WRITE_RULE, deps);
    }

    // Транзакция с телом: тело вызывается только после открытия транзакции.
    // Пока оно не запускалось, в базе ничего не произошло — при любой ошибке связи.
    const body = work as (tx: unknown) => unknown;
    let bodyStarted = false;
    const tracked = (tx: unknown): unknown => {
        bodyStarted = true;
        return body(tx);
    };
    return runWithDbRetry(
        () => start(tracked, ...options),
        { canRetry: () => !bodyStarted, holdDuringOutage: true },
        deps,
    );
}
