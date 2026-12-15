import { DB_FAILURE, DbFailure } from '../db-failure.util';
import { DbRetryRule, runWithDbRetry } from '../run-with-db-retry';
import {
    dbErrors,
    failingThenOk,
    makeRetryHarness,
    sum,
} from './db-retry.fixtures';

/** Как у чтения: повтор при любой ошибке связи, у входа не ждёт. */
const ANY: DbRetryRule = { canRetry: () => true };

const failing = (): Promise<string> => Promise.reject(dbErrors.cantReach());

describe('runWithDbRetry — запрос пережидает обрыв связи', () => {
    it('база отвечает — результат сразу, без пауз и записей в журнал', async () => {
        const { deps, sleeps, events } = makeRetryHarness();
        const run = failingThenOk([], 'ok');

        await expect(runWithDbRetry(run, ANY, deps)).resolves.toBe('ok');

        expect(run).toHaveBeenCalledTimes(1);
        expect(sleeps).toEqual([]);
        expect(events.outageStarted).not.toHaveBeenCalled();
        expect(events.recovered).not.toHaveBeenCalled();
    });

    it('связь оборвалась — ждёт и повторяет, пока база не вернётся', async () => {
        const { deps, sleeps, events } = makeRetryHarness();
        const run = failingThenOk(
            [dbErrors.cantReach, dbErrors.routerRefused, dbErrors.closed],
            'ok',
        );

        await expect(runWithDbRetry(run, ANY, deps)).resolves.toBe('ok');

        expect(run).toHaveBeenCalledTimes(4);
        expect(sleeps).toEqual([200, 400, 800]);
        expect(events.outageStarted).toHaveBeenCalledTimes(1);
        expect(events.recovered).toHaveBeenCalledWith({
            lastedMs: 1400,
            waited: 1,
        });
        expect(events.exhausted).not.toHaveBeenCalled();
    });

    it('база не вернулась за отведённое время — исходная ошибка, одно сообщение', async () => {
        const { deps, sleeps, events } = makeRetryHarness(5_000);
        const error = dbErrors.cantReach();
        const run = jest.fn<Promise<string>, []>().mockRejectedValue(error);

        await expect(runWithDbRetry(run, ANY, deps)).rejects.toBe(error);

        expect(sum(sleeps)).toBe(5_000);
        // Последняя пауза обрезана до остатка, чтобы попытка пришлась на самый срок
        expect(sleeps).toEqual([200, 400, 800, 1000, 1000, 1000, 600]);
        expect(events.exhausted).toHaveBeenCalledTimes(1);
        expect(events.exhausted).toHaveBeenCalledWith(5_000);
        expect(events.recovered).not.toHaveBeenCalled();
    });

    it('после исчерпанного ожидания новые запросы падают сразу, пока база лежит', async () => {
        const { deps, sleeps, events } = makeRetryHarness(5_000);
        await expect(runWithDbRetry(failing, ANY, deps)).rejects.toThrow();
        const pausesOfFirst = sleeps.length;

        await expect(runWithDbRetry(failing, ANY, deps)).rejects.toThrow();
        await expect(runWithDbRetry(failing, ANY, deps)).rejects.toThrow();

        expect(sleeps).toHaveLength(pausesOfFirst);
        expect(events.exhausted).toHaveBeenCalledTimes(1);
    });

    it('запрос, пришедший посреди сбоя, ждёт только остаток общего времени', async () => {
        const { deps, sleeps, now, advance } = makeRetryHarness(20_000);
        deps.window.noteFailure(now());
        advance(15_000);

        await expect(runWithDbRetry(failing, ANY, deps)).rejects.toThrow();

        expect(sum(sleeps)).toBe(5_000);
    });

    it('база вернулась — следующий сбой снова получает полное ожидание', async () => {
        const { deps, sleeps, events } = makeRetryHarness(5_000);
        await expect(runWithDbRetry(failing, ANY, deps)).rejects.toThrow();
        await runWithDbRetry(failingThenOk([], 'ok'), ANY, deps);
        sleeps.length = 0;

        const run = failingThenOk([dbErrors.cantReach, dbErrors.cantReach], 1);
        await expect(runWithDbRetry(run, ANY, deps)).resolves.toBe(1);

        expect(sleeps).toEqual([200, 400]);
        expect(events.outageStarted).toHaveBeenCalledTimes(2);
        expect(events.recovered).toHaveBeenCalledTimes(2);
    });

    it('давняя ошибка без восстановления не отнимает ожидание у нового сбоя', async () => {
        const { deps, sleeps, now, advance } = makeRetryHarness(20_000);
        deps.window.noteFailure(now());
        advance(60_000);

        const run = failingThenOk([dbErrors.closed, dbErrors.cantReach], 'ok');
        await expect(runWithDbRetry(run, ANY, deps)).resolves.toBe('ok');

        expect(sleeps).toEqual([200, 400]);
    });

    it('повтор запрещён для этого вида ошибки — ошибка сразу, но сбой отмечен', async () => {
        const { deps, sleeps, events } = makeRetryHarness();
        const error = dbErrors.closed();
        const run = jest.fn<Promise<string>, []>().mockRejectedValue(error);
        const canRetry = jest.fn(
            (failure: DbFailure) => failure === DB_FAILURE.NOT_APPLIED,
        );

        await expect(runWithDbRetry(run, { canRetry }, deps)).rejects.toBe(
            error,
        );

        expect(run).toHaveBeenCalledTimes(1);
        expect(canRetry).toHaveBeenCalledWith(DB_FAILURE.UNKNOWN_OUTCOME);
        expect(sleeps).toEqual([]);
        expect(events.outageStarted).toHaveBeenCalledWith(error);
    });

    it('время вышло — сообщение об этом выходит и там, где повтор запрещён', async () => {
        const { deps, events, now, advance } = makeRetryHarness(5_000);
        deps.window.noteFailure(now());
        advance(5_000);
        const never: DbRetryRule = { canRetry: () => false };

        await expect(runWithDbRetry(failing, never, deps)).rejects.toThrow();
        await expect(runWithDbRetry(failing, never, deps)).rejects.toThrow();

        expect(events.exhausted).toHaveBeenCalledTimes(1);
        expect(events.exhausted).toHaveBeenCalledWith(5_000);
    });

    it('ошибка данных — не повторяется и сбоем не считается', async () => {
        const { deps, sleeps, events, now } = makeRetryHarness();
        const error = dbErrors.duplicate();
        const run = jest.fn<Promise<string>, []>().mockRejectedValue(error);

        await expect(runWithDbRetry(run, ANY, deps)).rejects.toBe(error);

        expect(run).toHaveBeenCalledTimes(1);
        expect(sleeps).toEqual([]);
        expect(events.outageStarted).not.toHaveBeenCalled();
        expect(deps.window.waitUntil(now())).toBeNull();
    });

    it('нет свободных соединений (P2024) — не обрыв связи: не повторяется', async () => {
        const { deps, sleeps, events } = makeRetryHarness();
        const run = failingThenOk([dbErrors.poolTimeout], 'ok');

        await expect(runWithDbRetry(run, ANY, deps)).rejects.toMatchObject({
            code: 'P2024',
        });

        expect(sleeps).toEqual([]);
        expect(events.outageStarted).not.toHaveBeenCalled();
    });

    it('ошибка данных после обрыва связи прекращает повторы', async () => {
        const { deps, sleeps } = makeRetryHarness();
        const run = failingThenOk([dbErrors.cantReach, dbErrors.duplicate], 1);

        await expect(runWithDbRetry(run, ANY, deps)).rejects.toMatchObject({
            code: 'P2002',
        });

        expect(run).toHaveBeenCalledTimes(2);
        expect(sleeps).toEqual([200]);
    });
});

describe('runWithDbRetry — holdDuringOutage: во время сбоя попытка не делается', () => {
    const HOLD: DbRetryRule = { canRetry: () => true, holdDuringOutage: true };

    it('сбоя нет — попытка сразу, базу никто не проверяет', async () => {
        const { deps, sleeps, probe } = makeRetryHarness();
        const run = failingThenOk([], 'ok');

        await expect(runWithDbRetry(run, HOLD, deps)).resolves.toBe('ok');

        expect(sleeps).toEqual([]);
        expect(probe).not.toHaveBeenCalled();
    });

    it('идёт сбой — попытка только после того, как база начала принимать запись', async () => {
        const { deps, probe, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        probe
            .mockRejectedValueOnce(dbErrors.cantReach())
            .mockResolvedValueOnce(false);
        const run = failingThenOk([], 'ok');

        await expect(runWithDbRetry(run, HOLD, deps)).resolves.toBe('ok');

        expect(run).toHaveBeenCalledTimes(1);
        expect(probe).toHaveBeenCalledTimes(3);
        expect(run.mock.invocationCallOrder[0]).toBeGreaterThan(
            probe.mock.invocationCallOrder[2],
        );
    });

    it('ожидание у входа входит в общий срок: после него повторов уже нет', async () => {
        const { deps, probe, now } = makeRetryHarness(5_000);
        const startedAt = now();
        deps.window.noteFailure(startedAt);
        probe.mockImplementation(() => Promise.reject(dbErrors.cantReach()));
        const error = dbErrors.routerRefused();
        const run = jest.fn<Promise<string>, []>().mockRejectedValue(error);

        await expect(runWithDbRetry(run, HOLD, deps)).rejects.toBe(error);

        expect(run).toHaveBeenCalledTimes(1);
        expect(now() - startedAt).toBeGreaterThanOrEqual(5_000);
    });
});
