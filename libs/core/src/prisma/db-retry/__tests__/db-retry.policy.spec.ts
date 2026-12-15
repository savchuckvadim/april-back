import { withoutDbRetry } from '../db-retry-bypass';
import {
    isInsideTransaction,
    isReadOperation,
    retryQuery,
    retryTransaction,
    TransactionStarter,
} from '../db-retry.policy';
import { dbErrors, failingThenOk, makeRetryHarness } from './db-retry.fixtures';

type QueryMock = jest.Mock<Promise<string>, [unknown]>;

const queryFailing = (failures: ReadonlyArray<() => Error>): QueryMock => {
    const query = jest.fn<Promise<string>, [unknown]>();
    for (const failure of failures) query.mockRejectedValueOnce(failure());
    query.mockResolvedValue('ok');
    return query;
};

/** Обрыв связи: выполнился ли запрос — неизвестно. */
const LINK_LOST = [dbErrors.cantReach, dbErrors.closed];

const READS = ['findMany', 'findFirst', 'count'];
const WRITES = ['create', 'updateMany', '$queryRaw', '$executeRaw'];

describe('isReadOperation', () => {
    it('чтения моделей — да; записи и сырые запросы — нет', () => {
        expect(
            ['findMany', 'findUnique', 'findFirstOrThrow', 'count'].every(
                isReadOperation,
            ),
        ).toBe(true);
        expect(
            ['create', 'update', 'upsert', 'deleteMany', '$queryRaw'].some(
                isReadOperation,
            ),
        ).toBe(false);
    });
});

describe('isInsideTransaction', () => {
    it('узнаёт транзакцию по внутренним параметрам вызова Prisma', () => {
        expect(
            isInsideTransaction({
                __internalParams: { transaction: { kind: 'itx' } },
            }),
        ).toBe(true);
        expect(isInsideTransaction({ __internalParams: {} })).toBe(false);
        expect(isInsideTransaction({})).toBe(false);
    });
});

describe('retryQuery — один запрос вне транзакции', () => {
    const args = { where: { id: 1 } };

    it('база ответила отказом — повторяет и чтение, и запись', async () => {
        for (const operation of [...READS, ...WRITES]) {
            const { deps } = makeRetryHarness();
            const query = queryFailing([
                dbErrors.routerRefused,
                dbErrors.readOnly,
            ]);

            await expect(
                retryQuery({ operation, args, query }, deps),
            ).resolves.toBe('ok');

            expect(query).toHaveBeenCalledTimes(3);
            expect(query).toHaveBeenLastCalledWith(args);
        }
    });

    it('связь оборвалась — чтение повторяет', async () => {
        for (const operation of READS) {
            const { deps } = makeRetryHarness();
            const query = queryFailing(LINK_LOST);

            await expect(
                retryQuery({ operation, args, query }, deps),
            ).resolves.toBe('ok');

            expect(query).toHaveBeenCalledTimes(3);
        }
    });

    it('связь оборвалась — запись и сырой запрос не повторяет: выполнились ли они, неизвестно', async () => {
        for (const operation of WRITES) {
            for (const failure of LINK_LOST) {
                const { deps, sleeps } = makeRetryHarness();
                const error = failure();
                const query = jest
                    .fn<Promise<string>, [unknown]>()
                    .mockRejectedValue(error);

                await expect(
                    retryQuery({ operation, args, query }, deps),
                ).rejects.toBe(error);

                expect(query).toHaveBeenCalledTimes(1);
                expect(sleeps).toEqual([]);
            }
        }
    });

    it('идёт сбой — запись ждёт базу и отправляется один раз', async () => {
        const { deps, probe, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        probe.mockRejectedValueOnce(dbErrors.cantReach());
        const query = queryFailing([]);

        await expect(
            retryQuery({ operation: 'create', args, query }, deps),
        ).resolves.toBe('ok');

        expect(query).toHaveBeenCalledTimes(1);
        expect(query.mock.invocationCallOrder[0]).toBeGreaterThan(
            probe.mock.invocationCallOrder[1],
        );
    });

    it('идёт сбой, база не вернулась — запись отправлена один раз и получила ошибку', async () => {
        const { deps, probe, events, now } = makeRetryHarness(5_000);
        const startedAt = now();
        deps.window.noteFailure(startedAt);
        probe.mockImplementation(() => Promise.reject(dbErrors.cantReach()));
        const query = jest
            .fn<Promise<string>, [unknown]>()
            .mockRejectedValue(dbErrors.cantReach());

        await expect(
            retryQuery({ operation: 'update', args, query }, deps),
        ).rejects.toMatchObject({ code: 'P1001' });

        expect(query).toHaveBeenCalledTimes(1);
        expect(now() - startedAt).toBeGreaterThanOrEqual(5_000);
        expect(events.exhausted).toHaveBeenCalledTimes(1);
    });

    it('идёт сбой — чтение у входа не ждёт: идёт сразу и повторяется само', async () => {
        const { deps, probe, sleeps, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        const query = queryFailing([dbErrors.cantReach]);

        await expect(
            retryQuery({ operation: 'findMany', args, query }, deps),
        ).resolves.toBe('ok');

        expect(query).toHaveBeenCalledTimes(2);
        expect(sleeps).toEqual([200]);
        expect(probe).not.toHaveBeenCalled();
    });

    it('внутри транзакции запрос не повторяется и базу не ждёт', async () => {
        const { deps, sleeps, probe, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        const query = queryFailing([dbErrors.routerRefused]);
        const call = {
            operation: 'create',
            args,
            query,
            __internalParams: { transaction: { kind: 'batch' } },
        };

        await expect(retryQuery(call, deps)).rejects.toThrow(/2003/);

        expect(query).toHaveBeenCalledTimes(1);
        expect(sleeps).toEqual([]);
        expect(probe).not.toHaveBeenCalled();
    });

    it('withoutDbRetry — ошибка сразу, без ожидания', async () => {
        const { deps, sleeps, probe, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        const query = queryFailing([dbErrors.routerRefused]);

        await expect(
            withoutDbRetry(() =>
                retryQuery({ operation: 'create', args, query }, deps),
            ),
        ).rejects.toThrow(/2003/);

        expect(query).toHaveBeenCalledTimes(1);
        expect(sleeps).toEqual([]);
        expect(probe).not.toHaveBeenCalled();
    });
});

describe('retryTransaction — транзакция целиком', () => {
    type StartMock = jest.MockedFunction<TransactionStarter>;

    /** $transaction с телом: открывает транзакцию (может упасть), потом зовёт тело. */
    const interactiveStarter = (
        openFailures: ReadonlyArray<() => Error>,
    ): StartMock => {
        const open = failingThenOk(openFailures, undefined);
        return jest.fn<Promise<unknown>, [unknown, ...unknown[]]>(
            async work => {
                await open();
                return (work as (tx: unknown) => unknown)({ tx: true });
            },
        );
    };

    /** $transaction с пачкой запросов. */
    const batchStarter = (failures: ReadonlyArray<() => Error>): StartMock => {
        const start = jest.fn<Promise<unknown>, [unknown, ...unknown[]]>();
        for (const failure of failures) start.mockRejectedValueOnce(failure());
        return start.mockResolvedValue([1, 2]);
    };

    it('транзакция не открылась — повторяет при любой ошибке связи', async () => {
        const { deps } = makeRetryHarness();
        const start = interactiveStarter([
            dbErrors.closed,
            dbErrors.cantReach,
            dbErrors.readOnly,
        ]);
        const body = jest.fn().mockResolvedValue('done');
        const options = { timeout: 15_000 };

        await expect(
            retryTransaction(start, [body, options], deps),
        ).resolves.toBe('done');

        expect(start).toHaveBeenCalledTimes(4);
        expect(start.mock.calls[3][1]).toBe(options);
        expect(body).toHaveBeenCalledTimes(1);
        expect(body).toHaveBeenCalledWith({ tx: true });
    });

    it('тело уже запускалось — не повторяет: второй раз выполнять нельзя', async () => {
        const { deps, sleeps } = makeRetryHarness();
        const start = interactiveStarter([]);
        const body = jest.fn().mockRejectedValue(dbErrors.routerRefused());

        await expect(retryTransaction(start, [body], deps)).rejects.toThrow(
            /2003/,
        );

        expect(start).toHaveBeenCalledTimes(1);
        expect(body).toHaveBeenCalledTimes(1);
        expect(sleeps).toEqual([]);
    });

    it('обрыв при фиксации (после тела) — не повторяет', async () => {
        const { deps } = makeRetryHarness();
        const body = jest.fn().mockResolvedValue('done');
        const start: TransactionStarter = async work => {
            await (work as (tx: unknown) => Promise<unknown>)({});
            throw dbErrors.closed();
        };

        await expect(
            retryTransaction(start, [body], deps),
        ).rejects.toMatchObject({ code: 'P1017' });

        expect(body).toHaveBeenCalledTimes(1);
    });

    it('идёт сбой — транзакция ждёт базу и только потом открывается', async () => {
        const { deps, probe, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        probe.mockResolvedValueOnce(false);
        const start = interactiveStarter([]);
        const body = jest.fn().mockResolvedValue('done');

        await expect(retryTransaction(start, [body], deps)).resolves.toBe(
            'done',
        );

        expect(start).toHaveBeenCalledTimes(1);
        expect(start.mock.invocationCallOrder[0]).toBeGreaterThan(
            probe.mock.invocationCallOrder[1],
        );
    });

    it('пачка запросов: база ответила отказом — повторяет ту же пачку', async () => {
        const { deps } = makeRetryHarness();
        const batch = [Promise.resolve(1), Promise.resolve(2)];
        const start = batchStarter([dbErrors.routerRefused, dbErrors.readOnly]);

        await expect(retryTransaction(start, [batch], deps)).resolves.toEqual([
            1, 2,
        ]);

        expect(start).toHaveBeenCalledTimes(3);
        expect(start.mock.calls[2][0]).toBe(batch);
    });

    it('пачка запросов: связь оборвалась — не повторяет', async () => {
        for (const failure of LINK_LOST) {
            const { deps, sleeps } = makeRetryHarness();
            const start = batchStarter([failure]);

            await expect(
                retryTransaction(start, [[Promise.resolve(1)]], deps),
            ).rejects.toThrow();

            expect(start).toHaveBeenCalledTimes(1);
            expect(sleeps).toEqual([]);
        }
    });

    it('пачка запросов: идёт сбой — ждёт базу и отправляется один раз', async () => {
        const { deps, probe, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        probe.mockRejectedValueOnce(dbErrors.closed());
        const start = batchStarter([]);

        await expect(
            retryTransaction(start, [[Promise.resolve(1)]], deps),
        ).resolves.toEqual([1, 2]);

        expect(start).toHaveBeenCalledTimes(1);
        expect(probe).toHaveBeenCalledTimes(2);
    });

    it('withoutDbRetry — транзакция не повторяется и базу не ждёт', async () => {
        const { deps, probe, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        const start = interactiveStarter([dbErrors.routerRefused]);
        const body = jest.fn().mockResolvedValue('done');

        await expect(
            withoutDbRetry(() => retryTransaction(start, [body], deps)),
        ).rejects.toThrow(/2003/);

        expect(start).toHaveBeenCalledTimes(1);
        expect(body).not.toHaveBeenCalled();
        expect(probe).not.toHaveBeenCalled();
    });
});
