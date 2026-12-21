import { resolveReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import { KPI_SHEET_JOB_OPTIONS } from '@lib/kpi-sheet';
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

const setup = (working = true) => {
    const settings = { listActive: jest.fn(() => Promise.resolve(PORTALS)) };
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
        ),
        dispatcher,
        workingHours,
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
        const { overdue, dispatcher } = setup();
        // 16:50 UTC = 23:50 Новосибирска.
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
            KPI_SHEET_JOB_OPTIONS,
        );
    });
});
