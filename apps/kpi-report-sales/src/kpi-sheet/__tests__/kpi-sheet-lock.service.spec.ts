import { KpiSheetLockService } from '../services/kpi-sheet-lock.service';

const setup = (answers: (string | null)[]) => {
    const client = {
        set: jest.fn(() => Promise.resolve(answers.shift() ?? null)),
        eval: jest.fn(() => Promise.resolve(1)),
    };
    const redis = { getClient: () => client };
    return { service: new KpiSheetLockService(redis as never), client };
};

const wait = (sleep = jest.fn(() => Promise.resolve())) => ({
    waitMs: 15_000,
    pollMs: 5_000,
    sleep,
});

describe('KpiSheetLockService', () => {
    it('замок по переданному ключу: SET NX PX с токеном; снятие — только своим токеном', async () => {
        const { service, client } = setup(['OK']);
        const lock = await service.acquire(
            'kpi-google-sheet:write-lock:target:1-file:KPI',
            wait(),
        );
        expect(lock?.key).toBe('kpi-google-sheet:write-lock:target:1-file:KPI');
        expect(client.set).toHaveBeenCalledWith(
            'kpi-google-sheet:write-lock:target:1-file:KPI',
            lock?.token,
            'PX',
            15 * 60 * 1000,
            'NX',
        );
        if (!lock) throw new Error('нет замка');
        await service.release(lock);
        expect(client.eval).toHaveBeenCalledWith(
            expect.stringContaining("redis.call('get', KEYS[1]) == ARGV[1]"),
            1,
            lock.key,
            lock.token,
        );
    });

    it('занят — ждёт по 5 с до 15 с, затем null', async () => {
        const sleep = jest.fn(() => Promise.resolve());
        const { service, client } = setup([null, null, null, null]);
        expect(await service.acquire('k', wait(sleep))).toBeNull();
        expect(client.set).toHaveBeenCalledTimes(4);
        expect(sleep).toHaveBeenCalledTimes(3);
    });

    it('освободился во время ожидания — взят', async () => {
        const { service } = setup([null, 'OK']);
        expect(await service.acquire('k', wait())).not.toBeNull();
    });
});
