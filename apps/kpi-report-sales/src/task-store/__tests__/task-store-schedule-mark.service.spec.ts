import { Logger } from '@nestjs/common';
import { KpiTaskStoreScheduleMarkService } from '../services/task-store-schedule-mark.service';
import { DOMAIN } from './task-store.fixture';

const KEY = `kpi-task-store:scheduled-delta:${DOMAIN}`;

const setup = (stored: string | null = null, failing = false) => {
    const client = {
        get: jest.fn(() =>
            failing
                ? Promise.reject(new Error('Redis недоступен'))
                : Promise.resolve(stored),
        ),
        set: jest.fn(() =>
            failing
                ? Promise.reject(new Error('Redis недоступен'))
                : Promise.resolve('OK'),
        ),
    };
    return {
        service: new KpiTaskStoreScheduleMarkService({
            getClient: () => client,
        } as never),
        client,
    };
};

describe('KpiTaskStoreScheduleMarkService (метка дочитки по расписанию)', () => {
    afterEach(() => jest.restoreAllMocks());

    it('пишет момент ISO своим ключом на двое суток и читает его обратно', async () => {
        const at = new Date('2026-12-23T07:00:00Z');
        const { service, client } = setup(at.toISOString());
        await service.markScheduledDelta(DOMAIN, at);
        expect(client.set).toHaveBeenCalledWith(
            KEY,
            '2026-12-23T07:00:00.000Z',
            'PX',
            2 * 24 * 60 * 60 * 1000,
        );
        expect(await service.lastScheduledDelta(DOMAIN)).toEqual(at);
        expect(client.get).toHaveBeenCalledWith(KEY);
    });

    it('метки нет или мусор — null («пора»)', async () => {
        expect(await setup(null).service.lastScheduledDelta(DOMAIN)).toBeNull();
        expect(
            await setup('не дата').service.lastScheduledDelta(DOMAIN),
        ).toBeNull();
    });

    it('Redis недоступен — чтение null, запись — предупреждение, не сбой', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        const { service } = setup(null, true);
        expect(await service.lastScheduledDelta(DOMAIN)).toBeNull();
        await expect(
            service.markScheduledDelta(DOMAIN, new Date()),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('метка дочитки по расписанию'),
        );
    });
});
