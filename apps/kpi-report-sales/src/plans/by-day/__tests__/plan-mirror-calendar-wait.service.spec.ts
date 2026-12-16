import { Logger } from '@nestjs/common';
import {
    PLAN_MIRROR_CALENDAR_MAX_WAIT_MS,
    PLAN_MIRROR_CALENDAR_SINCE_TTL_SECONDS as TTL,
} from '../constants/plan-days.const';
import { PlanMirrorCalendarWaitService } from '../services/plan-mirror-calendar-wait.service';
import { memoryRedis } from './plan-mirror-redis.fixture';

const DOMAIN = 'alfacentr.bitrix24.ru';
const KEY = `kpi-plans:mirror-calendar-since:${DOMAIN}`;
const FIRST = new Date('2026-12-16T09:00:00.000Z');
const LATER = new Date('2026-12-16T10:00:00.000Z');
const ALERT = new Date('2026-12-16T15:05:00.000Z');

function makeWait() {
    const redis = memoryRedis();
    const wait = new PlanMirrorCalendarWaitService(redis.service as never);
    const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
    return { redis, wait, warn };
}

describe('PlanMirrorCalendarWaitService — момент первого отказа календаря зеркала', () => {
    afterEach(() => jest.restoreAllMocks());

    it('первый отказ ставит момент (SET NX, TTL — два окна ожидания), следующие читают его; ключ — по нормализованному домену', async () => {
        const { redis, wait, warn } = makeWait();

        await expect(
            wait.since(' AlfaCentr.Bitrix24.RU ', FIRST),
        ).resolves.toEqual(FIRST);
        await expect(wait.since(DOMAIN, LATER)).resolves.toEqual(FIRST);

        expect(redis.client.set).toHaveBeenCalledWith(
            KEY,
            FIRST.toISOString(),
            'EX',
            TTL,
            'NX',
        );
        expect(redis.store.get(KEY)).toBe(FIRST.toISOString());
        expect(redis.ttl.get(KEY)).toBe(TTL);
        expect(TTL * 1000).toBe(2 * PLAN_MIRROR_CALENDAR_MAX_WAIT_MS);
        expect(warn).not.toHaveBeenCalled();
    });

    it('в ключе не записанный здесь момент — окно с этого отказа, ключ перезаписан', async () => {
        const { redis, wait } = makeWait();
        redis.store.set(KEY, '2026-12-16');

        await expect(wait.since(DOMAIN, LATER)).resolves.toEqual(LATER);

        expect(redis.store.get(KEY)).toBe(LATER.toISOString());
        expect(redis.ttl.get(KEY)).toBe(TTL);
    });

    it('тревога закрывает окно («сравнить и удалить») только у воркера, заставшего прочитанный момент: ключ удалён, второй вызов с тем же моментом — false; следующий отказ открывает новое окно', async () => {
        const { redis, wait } = makeWait();
        const since = await wait.since(DOMAIN, FIRST);

        await expect(wait.closeAfterAlert(DOMAIN, since)).resolves.toBe(true);
        await expect(wait.closeAfterAlert(DOMAIN, since)).resolves.toBe(false);

        expect(redis.client.eval).toHaveBeenCalledTimes(2);
        expect(redis.client.eval).toHaveBeenCalledWith(
            expect.stringContaining("redis.call('get', KEYS[1]) == ARGV[1]"),
            1,
            KEY,
            FIRST.toISOString(),
        );
        expect(redis.client.eval.mock.calls[0][0]).toContain(
            "redis.call('del', KEYS[1])",
        );
        expect(redis.store.has(KEY)).toBe(false);
        expect(redis.ttl.has(KEY)).toBe(false);
        await expect(wait.since(DOMAIN, ALERT)).resolves.toEqual(ALERT);
        expect(redis.ttl.get(KEY)).toBe(TTL);
    });

    it('в ключе уже не прочитанный момент (окно закрыл другой воркер, следующий отказ открыл новое) — новое окно не трогается, false', async () => {
        const { redis, wait } = makeWait();
        await wait.since(DOMAIN, LATER);

        await expect(wait.closeAfterAlert(DOMAIN, FIRST)).resolves.toBe(false);

        expect(redis.store.get(KEY)).toBe(LATER.toISOString());
        expect(redis.ttl.get(KEY)).toBe(TTL);
    });

    it('зеркало записано — ключ портала удалён; закрывать после этого нечего (false), следующий отказ — новое окно', async () => {
        const { redis, wait } = makeWait();
        const since = await wait.since(DOMAIN, FIRST);

        await wait.clear(' AlfaCentr.bitrix24.ru');

        expect(redis.client.del).toHaveBeenCalledWith(KEY);
        expect(redis.store.has(KEY)).toBe(false);
        await expect(wait.closeAfterAlert(DOMAIN, since)).resolves.toBe(false);
        expect(redis.store.has(KEY)).toBe(false);
        await expect(wait.since(DOMAIN, LATER)).resolves.toEqual(LATER);
    });

    it('сбой Redis: момент — «сейчас», закрыть окно — false, удаление — без исключения; только warn в журнал, без тревоги', async () => {
        const { redis, wait, warn } = makeWait();
        const down = new Error('Redis недоступен');
        redis.client.set.mockRejectedValue(down);
        redis.client.eval.mockRejectedValue(down);
        redis.client.del.mockRejectedValue(down);

        await expect(wait.since(DOMAIN, LATER)).resolves.toEqual(LATER);
        await expect(wait.closeAfterAlert(DOMAIN, FIRST)).resolves.toBe(false);
        await expect(wait.clear(DOMAIN)).resolves.toBeUndefined();

        expect(warn.mock.calls.map(call => call.length)).toEqual([1, 1, 1]);
        const texts = warn.mock.calls.map(([message]) => message as string);
        texts.forEach(text => {
            expect(text).toContain(DOMAIN);
            expect(text).toContain('Redis недоступен');
        });
    });

    it('сбой чтения ключа (GET) — момент «сейчас», без исключения', async () => {
        const { redis, wait, warn } = makeWait();
        redis.client.get.mockRejectedValue(new Error('Redis недоступен'));

        await expect(wait.since(DOMAIN, LATER)).resolves.toEqual(LATER);

        expect(warn).toHaveBeenCalledTimes(1);
    });
});
