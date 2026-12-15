import { DayStoreRereadMarkService } from '../services/day-store-reread-mark.service';
import {
    DAY_STORE_LOCK_RELEASE_SCRIPT,
    DAY_STORE_LOCK_RENEW_SCRIPT,
} from '../services/day-store-lock.service';

const DOMAIN = 'april-garant.bitrix24.ru';
const AT = {
    domain: DOMAIN,
    period: { from: '2026-12-01', to: '2026-12-13' },
    source: 'calls' as const,
};
const KEY = `kpi-day-store:reread:${DOMAIN}:2026-12-01:2026-12-13:calls`;
const STAMP = '1765700000000';
const TTL = 3 * 60 * 60 * 1000;

const setup = (setReply: string | null = 'OK', exists = 1) => {
    const client = {
        set: jest.fn(() => Promise.resolve(setReply)),
        exists: jest.fn(() => Promise.resolve(exists)),
        eval: jest.fn(() => Promise.resolve(1)),
    };
    const service = new DayStoreRereadMarkService({
        getClient: () => client,
    } as never);
    return { service, client };
};

describe('DayStoreRereadMarkService: отметка «идёт перечитка»', () => {
    it('ставится атомарно (NX) со значением — меткой цепочки, TTL 3 часа; уже стоит — false', async () => {
        const { service, client } = setup();
        await expect(service.take(AT, STAMP)).resolves.toBe(true);
        expect(client.set).toHaveBeenCalledWith(KEY, STAMP, 'PX', TTL, 'NX');
        const busy = setup(null);
        await expect(busy.service.take(AT, STAMP)).resolves.toBe(false);
    });

    it('продление и снятие — только своей (Lua по метке цепочки)', async () => {
        const { service, client } = setup();
        await service.renew(AT, STAMP);
        await service.release(AT, STAMP);
        expect(client.eval).toHaveBeenCalledWith(
            DAY_STORE_LOCK_RENEW_SCRIPT,
            1,
            KEY,
            STAMP,
            String(TTL),
        );
        expect(client.eval).toHaveBeenCalledWith(
            DAY_STORE_LOCK_RELEASE_SCRIPT,
            1,
            KEY,
            STAMP,
        );
    });

    it('«идёт ли перечитка» — по тому же ключу (портал, период, источник)', async () => {
        const { service, client } = setup('OK', 0);
        await expect(service.isTaken(AT)).resolves.toBe(false);
        expect(client.exists).toHaveBeenCalledWith(KEY);
    });
});
