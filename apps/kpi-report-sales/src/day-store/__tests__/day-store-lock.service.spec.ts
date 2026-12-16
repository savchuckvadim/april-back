import { Logger } from '@nestjs/common';
import {
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOCK_REPORT_POLL_MS,
    DAY_STORE_LOCK_REPORT_WAIT,
    DAY_STORE_LOCK_REPORT_WAIT_MS,
    type DayStoreLockKind,
} from '../constants/day-store.const';
import {
    formatLockValue,
    parseLockValue,
} from '../lib/day-store-lock-value.util';
import {
    DAY_STORE_LOCK_RELEASE_SCRIPT,
    DAY_STORE_LOCK_RENEW_SCRIPT,
    DayStoreLockService,
} from '../services/day-store-lock.service';

const DOMAIN = 'gsirk.bitrix24.ru';
const KEY = `kpi-day-store:write-lock:${DOMAIN}`;
const TOP_UP = DAY_STORE_LOCK_KIND.topUp;

/** Значение замка соседа: вид работы, начало, токен. */
const heldBy = (kind: DayStoreLockKind): string =>
    formatLockValue({ kind, startedAt: new Date() }, 'neighbour');

const setup = (
    answers: (string | null)[] = ['OK'],
    holders: (string | null)[] = [],
) => {
    const client = {
        set: jest.fn(() => Promise.resolve(answers.shift() ?? null)),
        get: jest.fn(() =>
            Promise.resolve(
                (holders.length > 1 ? holders.shift() : holders[0]) ?? null,
            ),
        ),
        eval: jest.fn(() => Promise.resolve(1)),
    };
    const redis = { getClient: () => client };
    return { service: new DayStoreLockService(redis as never), client };
};

describe('DayStoreLockService', () => {
    afterEach(() => jest.useRealTimers());

    it('один замок записи на портал: ключ без дня, SET NX PX 2 минуты', async () => {
        const { service, client } = setup();
        const lock = await service.acquire(DOMAIN, TOP_UP);
        expect(lock?.key).toBe(KEY);
        expect(client.set).toHaveBeenCalledWith(
            KEY,
            lock?.token,
            'PX',
            120_000,
            'NX',
        );
        if (lock) await service.release(lock);
    });

    it('в значении замка — вид работы и момент начала; токены разных взятий разные', async () => {
        const { service } = setup(['OK', 'OK']);
        const first = await service.acquire(
            DOMAIN,
            DAY_STORE_LOCK_KIND.backfill,
        );
        const second = await service.acquire(DOMAIN, TOP_UP);
        if (!first || !second) throw new Error('замок не взят');
        expect(first.token).toMatch(/^backfill\|\d+\|[0-9a-f-]{36}$/);
        expect(second.token).toMatch(/^topup\|\d+\|/);
        expect(first.token).not.toBe(second.token);
        await service.release(first);
        await service.release(second);
    });

    it('пока операция идёт — продление каждые 30 с своим токеном; после снятия — нет', async () => {
        jest.useFakeTimers();
        const { service, client } = setup();
        const lock = await service.acquire(DOMAIN, TOP_UP);
        if (!lock) throw new Error('замок не взят');
        jest.advanceTimersByTime(30_000);
        expect(client.eval).toHaveBeenCalledWith(
            DAY_STORE_LOCK_RENEW_SCRIPT,
            1,
            lock.key,
            lock.token,
            '120000',
        );
        await service.release(lock);
        client.eval.mockClear();
        jest.advanceTimersByTime(60_000);
        expect(client.eval).not.toHaveBeenCalled();
    });

    it('продление вернуло 0 (замок уже не наш) — warn и больше не продлевает', async () => {
        jest.useFakeTimers();
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, client } = setup();
        client.eval.mockResolvedValue(0);
        const lock = await service.acquire(DOMAIN, TOP_UP);
        if (!lock) throw new Error('замок не взят');
        await jest.advanceTimersByTimeAsync(30_000);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('уже не наш'),
        );
        client.eval.mockClear();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(client.eval).not.toHaveBeenCalled();
        warn.mockRestore();
        await service.release(lock);
    });

    it('занят без ожидания — null', async () => {
        const { service } = setup([null]);
        expect(await service.acquire(DOMAIN, TOP_UP)).toBeNull();
    });

    it('с ожиданием: опрашивает, пока не освободится', async () => {
        const { service, client } = setup([null, null, 'OK']);
        const lock = await service.acquire(DOMAIN, TOP_UP, {
            waitMs: 1_000,
            pollMs: 1,
        });
        expect(lock).not.toBeNull();
        expect(client.set).toHaveBeenCalledTimes(3);
        // Без whileHeldBy держателя не спрашиваем (фоновые джобы — как раньше).
        expect(client.get).not.toHaveBeenCalled();
        if (lock) await service.release(lock);
    });

    it('с ожиданием: занят дольше ожидания — null', async () => {
        const { service } = setup([null, null, null, null, null, null]);
        expect(
            await service.acquire(DOMAIN, TOP_UP, { waitMs: 3, pollMs: 2 }),
        ).toBeNull();
    });

    it('путь отчёта: держит соседняя дочитка — ждём, освободилась — берём', async () => {
        const { service, client } = setup(
            [null, null, 'OK'],
            [heldBy(DAY_STORE_LOCK_KIND.callsTopUp)],
        );
        const lock = await service.acquire(DOMAIN, TOP_UP, {
            ...DAY_STORE_LOCK_REPORT_WAIT,
            pollMs: 1,
        });
        expect(lock).not.toBeNull();
        expect(client.set).toHaveBeenCalledTimes(3);
        if (lock) await service.release(lock);
    });

    it.each([
        DAY_STORE_LOCK_KIND.backfill,
        DAY_STORE_LOCK_KIND.nightly,
        DAY_STORE_LOCK_KIND.resync,
        DAY_STORE_LOCK_KIND.report,
        DAY_STORE_LOCK_KIND.dayLoad,
    ])(
        'путь отчёта: держит долгая работа (%s) — сразу null, без ожидания',
        async kind => {
            const { service, client } = setup([null, 'OK'], [heldBy(kind)]);
            const lock = await service.acquire(
                DOMAIN,
                TOP_UP,
                DAY_STORE_LOCK_REPORT_WAIT,
            );
            expect(lock).toBeNull();
            expect(client.set).toHaveBeenCalledTimes(1);
        },
    );

    it('путь отчёта: старое значение замка (голый uuid, воркер до выкладки) — держатель неизвестен, сразу null', async () => {
        const { service, client } = setup(
            [null, 'OK'],
            ['0b8a4c62-3f1e-4d2a-9c55-1d2e3f4a5b6c'],
        );
        expect(
            await service.acquire(DOMAIN, TOP_UP, DAY_STORE_LOCK_REPORT_WAIT),
        ).toBeNull();
        expect(client.set).toHaveBeenCalledTimes(1);
    });

    it('путь отчёта: замок освободился между SET и GET — сразу ещё раз, без паузы', async () => {
        const { service, client } = setup([null, 'OK'], [null]);
        const lock = await service.acquire(DOMAIN, TOP_UP, {
            ...DAY_STORE_LOCK_REPORT_WAIT,
            pollMs: 60_000,
        });
        expect(lock).not.toBeNull();
        expect(client.set).toHaveBeenCalledTimes(2);
        if (lock) await service.release(lock);
    });

    it('путь отчёта: соседняя дочитка не отпускает — ждём не дольше 15 с', async () => {
        jest.useFakeTimers();
        const { service, client } = setup([], [heldBy(TOP_UP)]);
        const started = Date.now();
        let settled: number | null = null;
        const pending = service
            .acquire(
                DOMAIN,
                DAY_STORE_LOCK_KIND.callsTopUp,
                DAY_STORE_LOCK_REPORT_WAIT,
            )
            .then(lock => {
                settled = Date.now() - started;
                return lock;
            });
        await jest.advanceTimersByTimeAsync(
            DAY_STORE_LOCK_REPORT_WAIT_MS - 1_000,
        );
        expect(settled).toBeNull();
        await jest.advanceTimersByTimeAsync(2_000);
        expect(await pending).toBeNull();
        expect(settled).not.toBeNull();
        expect(settled ?? Infinity).toBeLessThanOrEqual(
            DAY_STORE_LOCK_REPORT_WAIT_MS,
        );
        // Опрос раз в 0,5 с: ~30 попыток, а не сотни.
        expect(client.set.mock.calls.length).toBeLessThanOrEqual(31);
    });

    it('момент начала в значении — удачной попытки: ожидание соседа в «идёт N с» не входит', async () => {
        const start = Date.parse('2026-12-16T07:00:00Z');
        jest.useFakeTimers({ now: start });
        const { service, client } = setup([null, 'OK'], [heldBy(TOP_UP)]);
        const pending = service.acquire(
            DOMAIN,
            DAY_STORE_LOCK_KIND.callsTopUp,
            DAY_STORE_LOCK_REPORT_WAIT,
        );
        await jest.advanceTimersByTimeAsync(DAY_STORE_LOCK_REPORT_POLL_MS);
        const lock = await pending;
        if (!lock) throw new Error('замок не взят');
        expect(client.set).toHaveBeenCalledTimes(2);
        expect(parseLockValue(lock.token)?.startedAt.getTime()).toBe(
            start + DAY_STORE_LOCK_REPORT_POLL_MS,
        );
        await service.release(lock);
    });

    it('holder: кто держит замок портала; свободен или чужой формат — null', async () => {
        const startedAt = new Date('2026-12-16T05:54:46.000Z');
        const value = formatLockValue(
            { kind: DAY_STORE_LOCK_KIND.backfill, startedAt },
            'uuid',
        );
        expect(await setup([], [value]).service.holder(DOMAIN)).toEqual({
            kind: DAY_STORE_LOCK_KIND.backfill,
            startedAt,
        });
        expect(await setup([], [null]).service.holder(DOMAIN)).toBeNull();
        expect(await setup([], ['uuid']).service.holder(DOMAIN)).toBeNull();
    });

    it('снятие атомарно: Lua удаляет ключ только со своим токеном (значение целиком)', async () => {
        const { service, client } = setup();
        const lock = await service.acquire(DOMAIN, TOP_UP);
        if (!lock) throw new Error('замок не взят');
        await service.release(lock);
        expect(client.eval).toHaveBeenCalledWith(
            DAY_STORE_LOCK_RELEASE_SCRIPT,
            1,
            lock.key,
            lock.token,
        );
        expect(DAY_STORE_LOCK_RELEASE_SCRIPT).toContain(
            "redis.call('get', KEYS[1]) == ARGV[1]",
        );
    });
});
