import { Logger } from '@nestjs/common';
import { DAY_STORE_SYNC_OUTCOME } from '../../lib/day-store-sync.types';
import { DayStoreCallsAvailabilityService } from '../services/day-store-calls-availability.service';

const DOMAIN = 'gsirk.bitrix24.ru';
const KEY = `kpi-day-store:calls-unavailable:${DOMAIN}`;

const setup = (exists = 0) => {
    const client = {
        exists: jest.fn(() => Promise.resolve(exists)),
        set: jest.fn(() => Promise.resolve('OK')),
    };
    const service = new DayStoreCallsAvailabilityService({
        getClient: () => client,
    } as never);
    return { service, client };
};

describe('DayStoreCallsAvailabilityService: отметка «звонки недоступны»', () => {
    afterEach(() => jest.restoreAllMocks());

    it('отметки нет — грузим; есть — одна строка log и не грузим', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        await expect(setup(0).service.skipped(DOMAIN, 'звонки')).resolves.toBe(
            false,
        );
        expect(log).not.toHaveBeenCalled();
        await expect(setup(1).service.skipped(DOMAIN, 'звонки')).resolves.toBe(
            true,
        );
        expect(log).toHaveBeenCalledTimes(1);
    });

    it('отказ телефонии — отметка на сутки; другие исходы — нет', async () => {
        const { service, client } = setup();
        await service.noteResults(DOMAIN, [
            { day: '2026-12-14', outcome: DAY_STORE_SYNC_OUTCOME.ok, rows: 3 },
        ]);
        expect(client.set).not.toHaveBeenCalled();
        await service.noteResults(DOMAIN, [
            {
                day: '2026-12-14',
                outcome: DAY_STORE_SYNC_OUTCOME.unavailable,
                rows: 0,
            },
        ]);
        expect(client.set).toHaveBeenCalledWith(
            KEY,
            '1',
            'PX',
            24 * 60 * 60 * 1000,
        );
    });

    it('сбой Redis — «отметки нет», грузим как обычно', async () => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        const { service, client } = setup();
        client.exists.mockRejectedValue(new Error('Redis недоступен'));
        await expect(service.skipped(DOMAIN, 'звонки')).resolves.toBe(false);
    });
});
