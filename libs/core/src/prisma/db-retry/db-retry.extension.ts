import { Logger } from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import { resolveDbRetryMaxWaitMs } from './db-retry.config';
import { DbRetryEvents } from './db-retry-events';
import { DbOutageGate } from './db-outage-gate';
import { DbOutageWindow } from './db-outage-window';
import { DbRawQuery, isDbWritable } from './db-write-probe';
import { retryQuery, retryTransaction } from './db-retry.policy';
import { DbRetryDeps } from './run-with-db-retry';

const logger = new Logger('DbRetry');

const seconds = (ms: number): string =>
    (ms / 1000).toFixed(1).replace('.', ',');

const briefError = (error: unknown): string =>
    (error instanceof Error ? error.message : String(error))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);

/** probe — лёгкий запрос «база принимает запись?»: им проверяется сбой, пока записи ждут. */
export function createDbRetryDeps(
    probe: () => Promise<boolean>,
    maxWaitMs: number = resolveDbRetryMaxWaitMs(),
): DbRetryDeps {
    const events: DbRetryEvents = {
        outageStarted: error =>
            logger.warn(
                `База не отвечает — запросы ждут её до ${seconds(maxWaitMs)} с. Ошибка: ${briefError(error)}`,
            ),
        recovered: ({ lastedMs, waited }) =>
            logger.log(
                `База снова отвечает: сбой длился ${seconds(lastedMs)} с, дождались запросов: ${waited}`,
            ),
        exhausted: waitedMs =>
            logger.error(
                `База не отвечает дольше ${seconds(waitedMs)} с — запросы получают ошибку сразу, без ожидания`,
            ),
    };
    const clock = {
        window: new DbOutageWindow(maxWaitMs),
        now: (): number => Date.now(),
        sleep: (ms: number): Promise<void> =>
            new Promise(resolve => setTimeout(resolve, ms)),
        random: (): number => Math.random(),
        events,
    };
    return {
        ...clock,
        maxWaitMs,
        gate: new DbOutageGate({ ...clock, probe }),
    };
}

/** Те методы клиента Prisma, которые нужны расширению. */
interface ClientHost {
    $transaction: (...args: unknown[]) => Promise<unknown>;
    $queryRaw: DbRawQuery;
}

/**
 * Расширение Prisma: запросы пережидают обрыв связи с базой (db-retry.config.ts).
 *
 * Одно место на весь проект — подключается в PrismaService за флагом DB_RETRY.
 * Правила повтора — в db-retry.policy.ts.
 */
export const dbRetryExtension = Prisma.defineExtension(client => {
    const host = client as unknown as ClientHost;
    // Проверка идёт через исходный клиент, мимо этого расширения
    const deps = createDbRetryDeps(() =>
        isDbWritable(query => host.$queryRaw(query)),
    );

    return client.$extends({
        name: 'db-retry',
        query: {
            $allOperations(call) {
                return retryQuery(call, deps);
            },
        },
        client: {
            $transaction: (...args: unknown[]): Promise<unknown> =>
                retryTransaction(
                    (work, ...options) => host.$transaction(work, ...options),
                    args,
                    deps,
                ),
        },
    });
});
