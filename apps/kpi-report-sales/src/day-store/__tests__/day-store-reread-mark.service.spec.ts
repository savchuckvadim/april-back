import { DayStoreRereadMarkService } from '../services/day-store-reread-mark.service';

const DOMAIN = 'april-garant.bitrix24.ru';
const PERIOD = { from: '2026-12-01', to: '2026-12-13' };
const KEY = `kpi-day-store:reread:${DOMAIN}:2026-12-01:2026-12-13:calls`;

const setup = (setReply: string | null = 'OK', exists = 1) => {
    const client = {
        set: jest.fn(() => Promise.resolve(setReply)),
        exists: jest.fn(() => Promise.resolve(exists)),
        del: jest.fn(() => Promise.resolve(1)),
    };
    const service = new DayStoreRereadMarkService({
        getClient: () => client,
    } as never);
    return { service, client };
};

describe('DayStoreRereadMarkService: отметка «идёт перечитка»', () => {
    it('ставится атомарно (NX) с TTL 3 часа; уже стоит — false', async () => {
        const { service, client } = setup();
        await expect(service.take(DOMAIN, PERIOD, 'calls')).resolves.toBe(true);
        expect(client.set).toHaveBeenCalledWith(
            KEY,
            '1',
            'PX',
            3 * 60 * 60 * 1000,
            'NX',
        );
        const busy = setup(null);
        await expect(busy.service.take(DOMAIN, PERIOD, 'calls')).resolves.toBe(
            false,
        );
    });

    it('проверка и снятие — по тому же ключу (портал, период, источник)', async () => {
        const { service, client } = setup('OK', 0);
        await expect(service.isTaken(DOMAIN, PERIOD, 'calls')).resolves.toBe(
            false,
        );
        await service.release(DOMAIN, PERIOD, 'calls');
        expect(client.exists).toHaveBeenCalledWith(KEY);
        expect(client.del).toHaveBeenCalledWith(KEY);
    });
});
