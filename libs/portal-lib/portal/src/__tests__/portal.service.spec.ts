import { Logger } from '@nestjs/common';
import type { RedisService } from '@lib/core/redis/redis.service';
import type { APIOnlineClient } from '@lib/online';
import { PortalService } from '../portal.service';

const DOMAIN = 'april-dev.bitrix24.ru';
const KEY = `portal_${DOMAIN}`;
const portalOf = (id: number) => ({ id, domain: DOMAIN, deals: [] });

/** Redis в памяти: только то, чем пользуется сервис. */
class FakeRedis {
    readonly store = new Map<string, string>();

    get(key: string): Promise<string | null> {
        return Promise.resolve(this.store.get(key) ?? null);
    }

    set(key: string, value: string, ...flags: (string | number)[]) {
        if (flags.includes('NX') && this.store.has(key)) {
            return Promise.resolve(null);
        }
        this.store.set(key, value);
        return Promise.resolve('OK');
    }
}

describe('PortalService: слепок Laravel', () => {
    let redis: FakeRedis;
    let request: jest.Mock;
    let service: PortalService;

    const laravelAnswers = (id: number) =>
        request.mockResolvedValue({ resultCode: 0, data: portalOf(id) });

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'error').mockImplementation();
        redis = new FakeRedis();
        request = jest.fn();
        laravelAnswers(1);
        service = new PortalService(
            { getClient: () => redis } as unknown as RedisService,
            { request } as unknown as APIOnlineClient,
        );
    });

    afterEach(() => jest.restoreAllMocks());

    it('первый раз — запрос, дальше из кэша', async () => {
        await service.getPortalByDomain(DOMAIN);
        const portal = await service.getPortalByDomain(DOMAIN);

        expect(portal).toEqual(portalOf(1));
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('обновление заменяет слепок и в Redis, и в памяти', async () => {
        await service.getPortalByDomain(DOMAIN);
        await service.getPortalByDomain(DOMAIN);
        laravelAnswers(2);

        await expect(service.refreshByDomain(DOMAIN)).resolves.toEqual(
            portalOf(2),
        );
        await expect(service.getPortalByDomain(DOMAIN)).resolves.toEqual(
            portalOf(2),
        );
    });

    it('Laravel не ответил при обновлении — прежний слепок остаётся', async () => {
        await service.getPortalByDomain(DOMAIN);
        request.mockResolvedValue({ resultCode: 1, message: 'timeout' });

        await expect(service.refreshByDomain(DOMAIN)).rejects.toThrow(
            'timeout',
        );
        expect(redis.store.get(KEY)).toBe(JSON.stringify(portalOf(1)));
        await expect(service.getPortalByDomain(DOMAIN)).resolves.toEqual(
            portalOf(1),
        );
    });

    it('из Redis карта разбирается один раз, дальше все читают один объект', async () => {
        redis.store.set(KEY, JSON.stringify(portalOf(1)));
        const read = jest.spyOn(redis, 'get');

        const first = await service.getSharedPortal(DOMAIN);
        const second = await service.getSharedPortal(DOMAIN);

        expect(second).toBe(first);
        expect(read).toHaveBeenCalledTimes(1);
        expect(request).not.toHaveBeenCalled();
    });

    it('своя копия: правка не видна ни общей карте, ни следующему', async () => {
        redis.store.set(KEY, JSON.stringify(portalOf(1)));

        const own = await service.getPortalByDomain(DOMAIN);
        own.domain = 'испорчено';

        await expect(service.getSharedPortal(DOMAIN)).resolves.toEqual(
            portalOf(1),
        );
        await expect(service.getPortalByDomain(DOMAIN)).resolves.toEqual(
            portalOf(1),
        );
    });

    it('обновление не чаще раза в пять минут', async () => {
        await service.refreshByDomain(DOMAIN);
        await service.refreshByDomain(DOMAIN);

        expect(request).toHaveBeenCalledTimes(1);
    });
});
