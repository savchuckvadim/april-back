import { Logger } from '@nestjs/common';
import {
    DAY_STORE_LOCK_RELEASE_SCRIPT,
    DAY_STORE_LOCK_RENEW_SCRIPT,
    DayStoreLockService,
} from '../services/day-store-lock.service';

const setup = (answers: (string | null)[] = ['OK']) => {
    const client = {
        set: jest.fn(() => Promise.resolve(answers.shift() ?? null)),
        eval: jest.fn(() => Promise.resolve(1)),
    };
    const redis = { getClient: () => client };
    return { service: new DayStoreLockService(redis as never), client };
};

describe('DayStoreLockService', () => {
    afterEach(() => jest.useRealTimers());

    it('один замок записи на портал: ключ без дня, SET NX PX 2 минуты', async () => {
        const { service, client } = setup();
        const lock = await service.acquire('gsirk.bitrix24.ru');
        expect(lock?.key).toBe('kpi-day-store:write-lock:gsirk.bitrix24.ru');
        expect(client.set).toHaveBeenCalledWith(
            'kpi-day-store:write-lock:gsirk.bitrix24.ru',
            lock?.token,
            'PX',
            120_000,
            'NX',
        );
        if (lock) await service.release(lock);
    });

    it('пока операция идёт — продление каждые 30 с своим токеном; после снятия — нет', async () => {
        jest.useFakeTimers();
        const { service, client } = setup();
        const lock = await service.acquire('gsirk.bitrix24.ru');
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
        const lock = await service.acquire('gsirk.bitrix24.ru');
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
        expect(await service.acquire('gsirk.bitrix24.ru')).toBeNull();
    });

    it('с ожиданием: опрашивает, пока не освободится', async () => {
        const { service, client } = setup([null, null, 'OK']);
        const lock = await service.acquire('gsirk.bitrix24.ru', {
            waitMs: 1_000,
            pollMs: 1,
        });
        expect(lock).not.toBeNull();
        expect(client.set).toHaveBeenCalledTimes(3);
        if (lock) await service.release(lock);
    });

    it('с ожиданием: занят дольше ожидания — null', async () => {
        const { service } = setup([null, null, null, null, null, null]);
        expect(
            await service.acquire('gsirk.bitrix24.ru', {
                waitMs: 3,
                pollMs: 2,
            }),
        ).toBeNull();
    });

    it('снятие атомарно: Lua удаляет ключ только со своим токеном', async () => {
        const { service, client } = setup();
        const lock = await service.acquire('gsirk.bitrix24.ru');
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
