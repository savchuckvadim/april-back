import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import { JobNames, QueueNames } from '@/modules/queue';
import {
    KPI_DAY_STORE_JOB_OPTIONS,
    KPI_DAY_STORE_REREAD_JOB_OPTIONS,
    type KpiDayStoreRangeJob,
} from '@lib/kpi-day-store';
import type {
    DayStoreCheckJob,
    DayStoreQueueJob,
} from '../lib/day-store-check-job.type';
import { DAY_STORE_SYNC_OUTCOME } from '../lib/day-store-sync.types';
import {
    DayStoreQueueProcessor,
    summarizeDayResults,
} from '../queue/day-store.processor';

const DOMAIN = 'april-garant.bitrix24.ru';

const jobOf = (data: DayStoreQueueJob): Job<DayStoreQueueJob> =>
    ({ data }) as Job<DayStoreQueueJob>;

const rangeJob = (
    overrides: Partial<KpiDayStoreRangeJob> = {},
): KpiDayStoreRangeJob => ({
    kind: 'range',
    domain: DOMAIN,
    from: '2026-11-29',
    to: '2026-11-30',
    reason: 'resync',
    stamp: '1765700000000',
    chain: [],
    ...overrides,
});

const setup = () => {
    const sync = {
        syncDays: jest.fn(() =>
            Promise.resolve([
                {
                    day: '2026-11-29',
                    outcome: DAY_STORE_SYNC_OUTCOME.ok,
                    rows: 5,
                },
            ]),
        ),
    };
    const callsSync = {
        syncDays: jest.fn(() =>
            Promise.resolve([
                {
                    day: '2026-11-29',
                    outcome: DAY_STORE_SYNC_OUTCOME.ok,
                    rows: 40,
                },
            ]),
        ),
    };
    const nightly = { run: jest.fn(() => Promise.resolve({})) };
    const checks = { check: jest.fn(() => Promise.resolve(null)) };
    const topUps = { topUp: jest.fn(() => Promise.resolve({})) };
    const dispatcher = { dispatch: jest.fn(() => Promise.resolve({})) };
    const rereadMarks = {
        renew: jest.fn(() => Promise.resolve()),
        release: jest.fn(() => Promise.resolve()),
    };
    const processor = new DayStoreQueueProcessor(
        sync as never,
        callsSync as never,
        nightly as never,
        checks as never,
        topUps as never,
        dispatcher as never,
        rereadMarks as never,
    );
    return {
        processor,
        sync,
        callsSync,
        nightly,
        checks,
        topUps,
        dispatcher,
        rereadMarks,
    };
};

describe('DayStoreQueueProcessor', () => {
    it('перечитка — каждый день заново, дни от свежего к старому, с force из джобы; записи, затем телефония', async () => {
        const { processor, sync, callsSync } = setup();
        await processor.handle(jobOf(rangeJob({ force: true })));
        expect(sync.syncDays).toHaveBeenCalledWith(
            DOMAIN,
            ['2026-11-30', '2026-11-29'],
            {
                skipClosed: false,
                force: true,
                waitForLimit: true,
                lockKind: 'resync',
            },
        );
        expect(callsSync.syncDays).toHaveBeenCalledWith(
            DOMAIN,
            ['2026-11-30', '2026-11-29'],
            {
                skipClosed: false,
                force: true,
                waitForLimit: true,
                lockKind: 'resync',
            },
        );
        expect(sync.syncDays.mock.invocationCallOrder[0]).toBeLessThan(
            callsSync.syncDays.mock.invocationCallOrder[0],
        );
    });

    it('история — закрытые загруженные дни пропускаются', async () => {
        const { processor, sync } = setup();
        await processor.handle(jobOf(rangeJob({ reason: 'backfill' })));
        expect(sync.syncDays).toHaveBeenCalledWith(
            DOMAIN,
            ['2026-11-30', '2026-11-29'],
            {
                skipClosed: true,
                force: false,
                waitForLimit: true,
                lockKind: 'backfill',
            },
        );
    });

    it('цепочка: после месяца ставит следующий с остатком цепочки', async () => {
        const { processor, dispatcher } = setup();
        await processor.handle(
            jobOf(
                rangeJob({
                    reason: 'backfill',
                    chain: [
                        { from: '2026-12-01', to: '2026-12-31' },
                        { from: '2027-01-01', to: '2027-01-10' },
                    ],
                }),
            ),
        );
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_DAY_STORE,
            JobNames.KPI_DAY_STORE_TASK,
            expect.objectContaining({
                from: '2026-12-01',
                to: '2026-12-31',
                chain: [{ from: '2027-01-01', to: '2027-01-10' }],
            }) as Record<string, unknown>,
            `kpi-day-store:backfill:${DOMAIN}:2026-12-01:2026-12-31:1765700000000`,
            KPI_DAY_STORE_JOB_OPTIONS,
        );
    });

    it('месяц упал — следующий месяц цепочки всё равно ставится, ошибка в журнал с тревогой', async () => {
        const { processor, sync, dispatcher } = setup();
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        sync.syncDays.mockRejectedValueOnce(new Error('портал не найден'));
        await processor.handle(
            jobOf(
                rangeJob({ chain: [{ from: '2026-12-01', to: '2026-12-31' }] }),
            ),
        );
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('месяц упал'),
            expect.objectContaining({ telegram: true }),
        );
        error.mockRestore();
    });

    it('последний месяц цепочки — дальше ничего не ставит', async () => {
        const { processor, dispatcher } = setup();
        await processor.handle(jobOf(rangeJob()));
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('ночная задача и сверка — своим сервисам', async () => {
        const { processor, nightly, checks } = setup();
        await processor.handle(
            jobOf({ kind: 'nightly', domain: DOMAIN, today: '2026-12-15' }),
        );
        expect(nightly.run).toHaveBeenCalledWith(DOMAIN, '2026-12-15');
        const check: DayStoreCheckJob = {
            kind: 'check',
            domain: DOMAIN,
            from: '2026-12-14',
            to: '2026-12-14',
            userIds: [],
            view: {},
            baseline: { users: {} },
            truncated: [],
        };
        await processor.handle(jobOf(check));
        expect(checks.check).toHaveBeenCalledWith(
            check,
            expect.any(Date) as Date,
            {
                writeCheckResult: false,
            },
        );
    });

    it('сверка из отчёта: сначала дочитка, её сбой сверку не отменяет', async () => {
        const { processor, topUps, checks } = setup();
        const order: string[] = [];
        topUps.topUp.mockImplementation(() => {
            order.push('topup');
            return Promise.reject(new Error('обрыв'));
        });
        checks.check.mockImplementation(() => {
            order.push('check');
            return Promise.resolve(null);
        });
        await processor.handle(
            jobOf({
                kind: 'check',
                domain: DOMAIN,
                from: '2026-12-14',
                to: '2026-12-14',
                userIds: [],
                view: {},
                baseline: { users: {} },
                truncated: [],
            }),
        );
        expect(order).toEqual(['topup', 'check']);
    });

    it('сводка: исходы по видам, строки и дни с ошибкой', () => {
        const summary = summarizeDayResults([
            { day: '2026-12-01', outcome: DAY_STORE_SYNC_OUTCOME.ok, rows: 5 },
            {
                day: '2026-12-02',
                outcome: DAY_STORE_SYNC_OUTCOME.error,
                rows: 0,
                message: 'обрыв',
            },
            {
                day: '2026-12-03',
                outcome: DAY_STORE_SYNC_OUTCOME.skippedClosed,
                rows: 7,
            },
            {
                day: '2026-12-04',
                outcome: DAY_STORE_SYNC_OUTCOME.locked,
                rows: 0,
            },
        ]);
        expect(summary).toEqual({
            text: 'дней 4 (ok 1, error 1, skipped-closed 1, locked 1), строк 12',
            failed: ['2026-12-02: error — обрыв', '2026-12-04: locked'],
        });
    });

    it('перечитка по «Пересчитать» отчёта — только свой источник', async () => {
        const { processor, sync, callsSync } = setup();
        await processor.handle(
            jobOf(rangeJob({ reason: 'report', sources: ['calls'] })),
        );
        expect(sync.syncDays).not.toHaveBeenCalled();
        expect(callsSync.syncDays).toHaveBeenCalledWith(
            DOMAIN,
            ['2026-11-30', '2026-11-29'],
            {
                skipClosed: false,
                force: false,
                waitForLimit: true,
                lockKind: 'report',
            },
        );
    });

    it('«Пересчитать» цепочкой: следующий месяц — с опциями перечитки, отметка остаётся до конца цепочки', async () => {
        const { processor, dispatcher, rereadMarks } = setup();
        const period = { from: '2026-10-15', to: '2026-11-30' };
        await processor.handle(
            jobOf(
                rangeJob({
                    reason: 'report',
                    sources: ['calls'],
                    period,
                    chain: [{ from: '2026-10-15', to: '2026-10-31' }],
                }),
            ),
        );
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_DAY_STORE,
            JobNames.KPI_DAY_STORE_TASK,
            expect.objectContaining({
                from: '2026-10-15',
                to: '2026-10-31',
                chain: [],
                period,
            }) as Record<string, unknown>,
            expect.any(String),
            KPI_DAY_STORE_REREAD_JOB_OPTIONS,
        );
        expect(rereadMarks.release).not.toHaveBeenCalled();
        // Каждый месяц цепочки продлевает свою отметку (по метке цепочки).
        expect(rereadMarks.renew).toHaveBeenCalledWith(
            { domain: DOMAIN, period, source: 'calls' },
            '1765700000000',
        );

        // Последний месяц цепочки — отметка «идёт перечитка» снимается.
        await processor.handle(
            jobOf(
                rangeJob({
                    reason: 'report',
                    sources: ['calls'],
                    period,
                    from: '2026-10-15',
                    to: '2026-10-31',
                }),
            ),
        );
        expect(rereadMarks.release).toHaveBeenCalledWith(
            { domain: DOMAIN, period, source: 'calls' },
            '1765700000000',
        );
    });

    it('«Пересчитать»: следующий месяц не поставился — отметка снимается сразу', async () => {
        const { processor, dispatcher, rereadMarks } = setup();
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        dispatcher.dispatch.mockRejectedValueOnce(
            new Error('Redis недоступен'),
        );
        const period = { from: '2026-10-15', to: '2026-11-30' };
        await processor.handle(
            jobOf(
                rangeJob({
                    reason: 'report',
                    sources: ['events'],
                    period,
                    chain: [{ from: '2026-10-15', to: '2026-10-31' }],
                }),
            ),
        );
        expect(rereadMarks.release).toHaveBeenCalledWith(
            { domain: DOMAIN, period, source: 'events' },
            '1765700000000',
        );
        error.mockRestore();
    });

    it('история и перечитка из админки отметок не трогают', async () => {
        const { processor, rereadMarks } = setup();
        await processor.handle(jobOf(rangeJob()));
        expect(rereadMarks.release).not.toHaveBeenCalled();
        expect(rereadMarks.renew).not.toHaveBeenCalled();
    });
});
