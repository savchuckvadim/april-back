import { DbOutageGate } from '../db-outage-gate';
import { dbErrors, makeRetryHarness, sum } from './db-retry.fixtures';

const never = (): Promise<boolean> => new Promise<boolean>(() => undefined);

describe('DbOutageGate — запись ждёт базу, пока идёт сбой', () => {
    it('сбоя нет — не ждёт и базу не проверяет', async () => {
        const { deps, sleeps, probe } = makeRetryHarness();

        await deps.gate.hold();

        expect(sleeps).toEqual([]);
        expect(probe).not.toHaveBeenCalled();
    });

    it('идёт сбой — ждёт, пока проверка не пройдёт, и сообщает о восстановлении', async () => {
        const { deps, probe, events, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        probe
            .mockRejectedValueOnce(dbErrors.cantReach())
            .mockRejectedValueOnce(dbErrors.closed());

        await deps.gate.hold();

        expect(probe).toHaveBeenCalledTimes(3);
        expect(deps.window.waitUntil(now())).toBeNull();
        expect(events.recovered).toHaveBeenCalledTimes(1);
        expect(events.recovered).toHaveBeenCalledWith(
            expect.objectContaining({ waited: 1 }),
        );
    });

    it('узел отвечает, но принимает только чтение — запись продолжает ждать', async () => {
        const { deps, probe, events, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        probe.mockResolvedValueOnce(false).mockResolvedValueOnce(false);

        await deps.gate.hold();

        expect(probe).toHaveBeenCalledTimes(3);
        expect(events.recovered).toHaveBeenCalledTimes(1);
    });

    it('несколько ждущих — проверка одна на всех', async () => {
        const { deps, probe, events, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        probe.mockRejectedValueOnce(dbErrors.cantReach());

        await Promise.all([
            deps.gate.hold(),
            deps.gate.hold(),
            deps.gate.hold(),
        ]);

        expect(probe).toHaveBeenCalledTimes(2);
        expect(events.recovered).toHaveBeenCalledWith(
            expect.objectContaining({ waited: 3 }),
        );
    });

    it('база не вернулась — выходит по общему сроку', async () => {
        const { deps, probe, events, now } = makeRetryHarness(5_000);
        const startedAt = now();
        deps.window.noteFailure(startedAt);
        probe.mockImplementation(() => Promise.reject(dbErrors.cantReach()));

        await deps.gate.hold();

        expect(now() - startedAt).toBeGreaterThanOrEqual(5_000);
        expect(events.recovered).not.toHaveBeenCalled();
    });

    it('пока запись ждала, сбой не «устарел»: ошибка после срока не открывает новое ожидание', async () => {
        const { deps, probe, now } = makeRetryHarness(5_000);
        deps.window.noteFailure(now());
        probe.mockImplementation(() => Promise.reject(dbErrors.poolTimeout()));

        await deps.gate.hold();

        expect(deps.window.noteFailure(now()).opened).toBe(false);
        expect(deps.window.waitUntil(now())).toBeNull();
    });

    it('проверка зависла вместе с сетью — ждущий всё равно выходит по сроку', async () => {
        const { deps, probe, sleeps, now } = makeRetryHarness(5_000);
        deps.window.noteFailure(now());
        probe.mockImplementation(never);

        await deps.gate.hold();

        expect(probe).toHaveBeenCalledTimes(1);
        expect(sum(sleeps)).toBe(5_000);
    });

    it('время ожидания уже вышло — не ждёт: запись получит ошибку сразу', async () => {
        const { deps, sleeps, probe, now, advance } = makeRetryHarness(5_000);
        deps.window.noteFailure(now());
        advance(5_000);

        await deps.gate.hold();

        expect(sleeps).toEqual([]);
        expect(probe).not.toHaveBeenCalled();
    });

    it('окно закрыл чужой успешный запрос — ждущий выходит сразу', async () => {
        const { deps, events, now } = makeRetryHarness();
        deps.window.noteFailure(now());
        let polls = 0;
        const gate = new DbOutageGate({
            ...deps,
            probe: never,
            sleep: ms => {
                polls += 1;
                if (polls === 3) deps.window.noteSuccess(now());
                return deps.sleep(ms);
            },
        });

        await gate.hold();

        expect(polls).toBe(3);
        expect(events.recovered).not.toHaveBeenCalled();
    });
});
