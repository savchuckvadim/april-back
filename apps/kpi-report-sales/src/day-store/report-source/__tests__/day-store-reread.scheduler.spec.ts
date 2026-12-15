import { Logger } from '@nestjs/common';
import { JobNames, QueueNames } from '@/modules/queue';
import {
    KPI_DAY_STORE_REREAD_JOB_OPTIONS,
    type KpiDayStoreRangeJob,
} from '@lib/kpi-day-store';
import {
    DayStoreRereadScheduler,
    rereadPeriodOf,
} from '../day-store-reread.scheduler';

const DOMAIN = 'april-garant.bitrix24.ru';
/** 14.12.2026 15:00 по Москве. */
const NOW = new Date('2026-12-14T12:00:00Z');

const setup = (taken = true) => {
    const dispatcher = {
        dispatch: jest.fn<
            Promise<unknown>,
            [QueueNames, JobNames, KpiDayStoreRangeJob, string, unknown]
        >(() => Promise.resolve({})),
    };
    const marks = {
        take: jest.fn(() => Promise.resolve(taken)),
        isTaken: jest.fn(() => Promise.resolve(false)),
        release: jest.fn(() => Promise.resolve()),
    };
    const scheduler = new DayStoreRereadScheduler(
        dispatcher as never,
        marks as never,
    );
    return { scheduler, dispatcher, marks };
};

describe('DayStoreRereadScheduler: «Пересчитать» в режиме on', () => {
    afterEach(() => jest.restoreAllMocks());

    it('период — до сегодняшнего дня портала; целиком в будущем — нет', () => {
        expect(
            rereadPeriodOf({
                domain: DOMAIN,
                from: '2026-12-10',
                to: '2026-12-31',
                now: NOW,
            }),
        ).toEqual({ from: '2026-12-10', to: '2026-12-14' });
        expect(
            rereadPeriodOf({
                domain: DOMAIN,
                from: '2026-12-20',
                to: '2026-12-31',
                now: NOW,
            }),
        ).toBeNull();
    });

    it('цепочкой по месяцам от свежего к старому, с отметкой «идёт перечитка» и периодом в джобе', async () => {
        const { scheduler, dispatcher, marks } = setup();
        await scheduler.request(
            { domain: DOMAIN, from: '2026-10-20', to: '2026-12-31', now: NOW },
            'calls',
        );
        const period = { from: '2026-10-20', to: '2026-12-14' };
        expect(marks.take).toHaveBeenCalledWith(
            { domain: DOMAIN, period, source: 'calls' },
            String(NOW.getTime()),
        );
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
        const [queue, name, job, jobId, options] =
            dispatcher.dispatch.mock.calls[0];
        expect(queue).toBe(QueueNames.KPI_DAY_STORE);
        expect(name).toBe(JobNames.KPI_DAY_STORE_TASK);
        expect(job).toEqual({
            kind: 'range',
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-14',
            reason: 'report',
            stamp: String(NOW.getTime()),
            chain: [
                { from: '2026-11-01', to: '2026-11-30' },
                { from: '2026-10-20', to: '2026-10-31' },
            ],
            sources: ['calls'],
            period,
        });
        expect(jobId).toBe(
            `kpi-day-store:report:${DOMAIN}:2026-12-01:2026-12-14:${NOW.getTime()}`,
        );
        expect(options).toBe(KPI_DAY_STORE_REREAD_JOB_OPTIONS);
    });

    it('перечитка того же периода уже идёт — вторая не ставится', async () => {
        const { scheduler, dispatcher } = setup(false);
        await scheduler.request(
            { domain: DOMAIN, from: '2026-12-10', to: '2026-12-12', now: NOW },
            'events',
        );
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('длиннее 93 дней или целиком в будущем — не ставится и отметка не берётся', async () => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        const { scheduler, dispatcher, marks } = setup();
        await scheduler.request(
            { domain: DOMAIN, from: '2026-01-01', to: '2026-12-10', now: NOW },
            'calls',
        );
        await scheduler.request(
            { domain: DOMAIN, from: '2026-12-20', to: '2026-12-31', now: NOW },
            'calls',
        );
        expect(marks.take).not.toHaveBeenCalled();
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('сбой постановки — warn, отметка снимается', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { scheduler, dispatcher, marks } = setup();
        dispatcher.dispatch.mockRejectedValueOnce(
            new Error('Redis недоступен'),
        );
        await expect(
            scheduler.request(
                {
                    domain: DOMAIN,
                    from: '2026-12-10',
                    to: '2026-12-12',
                    now: NOW,
                },
                'calls',
            ),
        ).resolves.toBeUndefined();
        expect(marks.release).toHaveBeenCalledWith(
            {
                domain: DOMAIN,
                period: { from: '2026-12-10', to: '2026-12-12' },
                source: 'calls',
            },
            String(NOW.getTime()),
        );
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'перечитка не поставлена — Redis недоступен',
            ),
        );
    });

    it('«идёт перечитка»: по отметке периода; сбой чтения — считаем, что идёт', async () => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        const { scheduler, marks } = setup();
        const query = {
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-13',
            now: NOW,
        };
        await expect(scheduler.inProgress(query, 'calls')).resolves.toBe(false);
        expect(marks.isTaken).toHaveBeenCalledWith({
            domain: DOMAIN,
            period: { from: '2026-12-01', to: '2026-12-13' },
            source: 'calls',
        });
        marks.isTaken.mockRejectedValueOnce(new Error('Redis недоступен'));
        await expect(scheduler.inProgress(query, 'calls')).resolves.toBe(true);
    });
});
