import { resolveReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import {
    KPI_SHEET_JOB_OPTIONS,
    KPI_SHEET_OVERDUE_JOB_OPTIONS,
} from '@lib/kpi-sheet';
import {
    KPI_SHEET_OVERDUE_CRON,
    KpiSheetOverdueScheduler,
} from '../cron/kpi-sheet-overdue.scheduler';
import {
    KPI_SHEET_HOURLY_CRON,
    KpiSheetScheduler,
} from '../cron/kpi-sheet.scheduler';

const settingsOf = (todayHourly: boolean, backfillDays = 3) =>
    resolveReportSheetSettings({
        enabled: true,
        spreadsheet: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
        tabName: '',
        todayHourly,
        backfillDays,
    });

const PORTALS = [
    // Новосибирск, UTC+7.
    {
        portalId: 1,
        domain: 'alfacentr.bitrix24.ru',
        settings: settingsOf(false),
    },
    // Иркутск, UTC+8: сегодняшние строки каждый час.
    { portalId: 2, domain: 'gsirk.bitrix24.ru', settings: settingsOf(true, 5) },
];

const setup = (working = true, snapshotTaken = false) => {
    const settings = { listActive: jest.fn(() => Promise.resolve(PORTALS)) };
    const portals = {
        requirePortalId: jest.fn((domain: string) =>
            Promise.resolve(
                BigInt(
                    PORTALS.find(item => item.domain === domain)?.portalId ?? 0,
                ),
            ),
        ),
    };
    const values = { hasDay: jest.fn(() => Promise.resolve(snapshotTaken)) };
    const workingHours = {
        isWorkingTime: jest.fn(() => Promise.resolve(working)),
    };
    const dispatcher = { dispatch: jest.fn(() => Promise.resolve({})) };
    return {
        scheduler: new KpiSheetScheduler(
            settings as never,
            workingHours as never,
            dispatcher as never,
        ),
        overdue: new KpiSheetOverdueScheduler(
            settings as never,
            dispatcher as never,
            portals as never,
            values as never,
        ),
        dispatcher,
        workingHours,
        values,
    };
};

describe('KpiSheetScheduler', () => {
    it('тики ежечасные: запись на :30, снимок на :50', () => {
        expect(KPI_SHEET_HOURLY_CRON).toBe('30 * * * *');
        expect(KPI_SHEET_OVERDUE_CRON).toBe('50 * * * *');
    });

    it('04:30 по местному времени — ночная запись последних дней по вчера', async () => {
        const { scheduler, dispatcher } = setup(false);
        // 21:30 UTC = 04:30 Новосибирска 21.12 и 05:30 Иркутска.
        const jobIds = await scheduler.dispatchAll(
            new Date('2026-12-20T21:30:00.000Z'),
        );
        expect(jobIds).toEqual([
            'kpi-google-sheet:nightly:alfacentr.bitrix24.ru:2026-12-18:2026-12-20:2026-12-21',
        ]);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'kpi-google-sheet',
            'kpi-google-sheet-task',
            {
                kind: 'write',
                domain: 'alfacentr.bitrix24.ru',
                reason: 'nightly',
                from: '2026-12-18',
                to: '2026-12-20',
                stamp: '2026-12-21',
            },
            jobIds[0],
            KPI_SHEET_JOB_OPTIONS,
        );
    });

    it('сегодняшняя строка — только у включивших и только в рабочее время портала', async () => {
        const working = setup(true);
        // 03:30 UTC = 11:30 Иркутска, 10:30 Новосибирска.
        const jobIds = await working.scheduler.dispatchAll(
            new Date('2026-12-21T03:30:00.000Z'),
        );
        expect(jobIds).toEqual([
            'kpi-google-sheet:today:gsirk.bitrix24.ru:2026-12-21:2026-12-21:11',
        ]);
        expect(working.workingHours.isWorkingTime).toHaveBeenCalledTimes(1);
        const evening = setup(false);
        expect(
            await evening.scheduler.dispatchAll(
                new Date('2026-12-21T13:30:00.000Z'),
            ),
        ).toEqual([]);
    });

    it('сбой постановки одного портала обход не прерывает', async () => {
        const { scheduler, dispatcher } = setup(true);
        dispatcher.dispatch.mockRejectedValueOnce(new Error('redis'));
        const jobIds = await scheduler.dispatchAll(
            new Date('2026-12-20T20:30:00.000Z'),
        );
        // 20:30 UTC = 04:30 Иркутска (ночная запись упала), у Новосибирска 03:30 — не его слот.
        expect(jobIds).toEqual([]);
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it('снимок просрочек — в 23:50 по местному времени, за местный день', async () => {
        // Снимок за вчера у Иркутска есть — догоняющего нет.
        const { overdue, dispatcher } = setup(true, true);
        // 16:50 UTC = 23:50 Новосибирска (у Иркутска 00:50).
        expect(
            await overdue.dispatchAll(new Date('2026-12-20T16:50:00.000Z')),
        ).toEqual([
            'kpi-google-sheet:overdue:alfacentr.bitrix24.ru:2026-12-20',
        ]);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'kpi-google-sheet',
            'kpi-google-sheet-task',
            {
                kind: 'overdue_snapshot',
                domain: 'alfacentr.bitrix24.ru',
                day: '2026-12-20',
            },
            'kpi-google-sheet:overdue:alfacentr.bitrix24.ru:2026-12-20',
            KPI_SHEET_OVERDUE_JOB_OPTIONS,
        );
        expect(KPI_SHEET_OVERDUE_JOB_OPTIONS).toEqual(
            expect.objectContaining({
                attempts: 3,
                backoff: { type: 'fixed', delay: 90_000 },
            }),
        );
    });

    it('снимка за вчера нет — догоняющий в 00:50 и 01:50 по местному, свой jobId по часу', async () => {
        const { overdue, dispatcher, values } = setup();
        // 17:50 UTC = 00:50 Новосибирска и 01:50 Иркутска 21.12.
        const jobIds = await overdue.dispatchAll(
            new Date('2026-12-20T17:50:00.000Z'),
        );
        expect(jobIds).toEqual([
            'kpi-google-sheet:overdue:alfacentr.bitrix24.ru:2026-12-20:catchup-0',
            'kpi-google-sheet:overdue:gsirk.bitrix24.ru:2026-12-20:catchup-1',
        ]);
        expect(values.hasDay).toHaveBeenCalledWith(
            1n,
            '2026-12-20',
            'tasks_open_overdue_eod',
        );
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'kpi-google-sheet',
            'kpi-google-sheet-task',
            {
                kind: 'overdue_snapshot',
                domain: 'alfacentr.bitrix24.ru',
                day: '2026-12-20',
                catchUp: true,
            },
            jobIds[0],
            KPI_SHEET_OVERDUE_JOB_OPTIONS,
        );
    });

    it('снимок за вчера есть или уже 02:50 — догоняющего нет', async () => {
        const taken = setup(true, true);
        expect(
            await taken.overdue.dispatchAll(
                new Date('2026-12-20T17:50:00.000Z'),
            ),
        ).toEqual([]);
        const late = setup();
        // 19:50 UTC = 02:50 Новосибирска, 03:50 Иркутска.
        expect(
            await late.overdue.dispatchAll(
                new Date('2026-12-20T19:50:00.000Z'),
            ),
        ).toEqual([]);
        expect(late.values.hasDay).not.toHaveBeenCalled();
    });
});
