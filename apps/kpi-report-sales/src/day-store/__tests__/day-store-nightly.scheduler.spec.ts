import { JobNames, QueueNames } from '@/modules/queue';
import { KPI_DAY_STORE_JOB_OPTIONS } from '@lib/kpi-day-store';
import {
    DAY_STORE_NIGHTLY_CRON,
    DayStoreNightlyScheduler,
} from '../cron/day-store-nightly.scheduler';

/** Порталы трёх поясов: Новосибирск (+7), Иркутск (+8), Москва (+3). */
const ALFACENTR = 'alfacentr.bitrix24.ru';
const GSIRK = 'gsirk.bitrix24.ru';
const GARANT = 'april-garant.bitrix24.ru';

const setup = (domains: string[] = [ALFACENTR, GSIRK, GARANT]) => {
    const modes = { enabledDomains: jest.fn(() => Promise.resolve(domains)) };
    const dispatcher = { dispatch: jest.fn(() => Promise.resolve({})) };
    const scheduler = new DayStoreNightlyScheduler(
        modes as never,
        dispatcher as never,
    );
    return { scheduler, dispatcher };
};

describe('DayStoreNightlyScheduler', () => {
    it('тик ежечасный на минуте слота', () => {
        expect(DAY_STORE_NIGHTLY_CRON).toBe('30 * * * *');
    });

    it.each([
        ['Новосибирск', ALFACENTR, '2026-12-14T19:30:00Z'],
        ['Иркутск', GSIRK, '2026-12-14T18:30:00Z'],
        ['Москва', GARANT, '2026-12-14T23:30:00Z'],
    ])(
        '%s: в 02:30 по местному времени — джоба только этому порталу',
        async (_city, domain, iso) => {
            const { scheduler, dispatcher } = setup();
            const jobIds = await scheduler.dispatchAll(new Date(iso));
            expect(jobIds).toEqual([
                `kpi-day-store:nightly:${domain}:2026-12-15`,
            ]);
            expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
            expect(dispatcher.dispatch).toHaveBeenCalledWith(
                QueueNames.KPI_DAY_STORE,
                JobNames.KPI_DAY_STORE_TASK,
                { kind: 'nightly', domain, today: '2026-12-15' },
                `kpi-day-store:nightly:${domain}:2026-12-15`,
                KPI_DAY_STORE_JOB_OPTIONS,
            );
        },
    );

    it('не местный час — джоб нет; порталы без режима не обходятся', async () => {
        const { scheduler, dispatcher } = setup();
        expect(
            await scheduler.dispatchAll(new Date('2026-12-14T12:30:00Z')),
        ).toEqual([]);
        expect(dispatcher.dispatch).not.toHaveBeenCalled();

        const empty = setup([]);
        expect(
            await empty.scheduler.dispatchAll(new Date('2026-12-14T23:30:00Z')),
        ).toEqual([]);
    });

    it('сбой постановки одного портала не прерывает обход', async () => {
        const { scheduler, dispatcher } = setup([GARANT, 'other.bitrix24.ru']);
        dispatcher.dispatch
            .mockRejectedValueOnce(new Error('Redis недоступен'))
            .mockResolvedValueOnce({});
        const jobIds = await scheduler.dispatchAll(
            new Date('2026-12-14T23:30:00Z'),
        );
        expect(jobIds).toEqual([
            'kpi-day-store:nightly:other.bitrix24.ru:2026-12-15',
        ]);
    });
});
