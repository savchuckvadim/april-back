import { BadRequestException } from '@nestjs/common';
import { resolveReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import { KPI_SHEET_JOB_OPTIONS } from '../constants/kpi-sheet-jobs.const';
import { KpiSheetJobsService } from '../services/kpi-sheet-jobs.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const NOW = new Date('2026-12-21T05:00:00.000Z');

const setup = (
    options: {
        spreadsheet?: string;
        marker?: 'OK' | null;
        busy?: unknown[];
    } = {},
) => {
    const settings = {
        forDomain: jest.fn(() =>
            Promise.resolve(
                resolveReportSheetSettings({
                    enabled: false,
                    spreadsheet:
                        options.spreadsheet ??
                        '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
                    tabName: '',
                    todayHourly: false,
                    backfillDays: 3,
                }),
            ),
        ),
        dependencies: jest.fn(() =>
            Promise.resolve({ storeEnabled: true, plansByDay: true }),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const queue = {
        getJobs: jest.fn(() => Promise.resolve(options.busy ?? [])),
    };
    const dispatcher = {
        dispatch: jest.fn(() => Promise.resolve({})),
        getQueue: jest.fn(() => queue),
    };
    const client = {
        set: jest.fn(() =>
            Promise.resolve(
                options.marker === undefined ? 'OK' : options.marker,
            ),
        ),
    };
    const redis = { getClient: () => client };
    const service = new KpiSheetJobsService(
        settings as never,
        portals as never,
        dispatcher as never,
        redis as never,
    );
    return { service, dispatcher, client };
};

describe('KpiSheetJobsService', () => {
    it('с днями — джоба записи с уникальной меткой; ночная запись выключена — пишется по кнопке', async () => {
        const { service, dispatcher } = setup();
        const result = await service.write(
            { domain: DOMAIN, from: '2026-12-18', to: '2026-12-20' },
            NOW,
        );
        const jobId = `kpi-google-sheet:manual:${DOMAIN}:2026-12-18:2026-12-20:${NOW.getTime()}`;
        expect(result).toEqual(
            expect.objectContaining({
                status: 'queued',
                jobId,
                from: '2026-12-18',
                to: '2026-12-20',
            }),
        );
        expect(result.notes[0]).toContain('Ночная запись выключена');
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            'kpi-google-sheet',
            'kpi-google-sheet-task',
            {
                kind: 'write',
                domain: DOMAIN,
                reason: 'manual',
                from: '2026-12-18',
                to: '2026-12-20',
                stamp: String(NOW.getTime()),
            },
            jobId,
            KPI_SHEET_JOB_OPTIONS,
        );
    });

    it('без дней — окно ночной записи (дни считает воркер)', async () => {
        const { service, dispatcher } = setup();
        const result = await service.write({ domain: DOMAIN }, NOW);
        expect(result.from).toBeNull();
        expect(result.jobId).toBe(
            `kpi-google-sheet:manual:${DOMAIN}:default:default:${NOW.getTime()}`,
        );
        const [, , job] = dispatcher.dispatch.mock.calls[0] as unknown[];
        expect(job).not.toHaveProperty('from');
    });

    it('один край периода или шире предела — 400', async () => {
        const { service } = setup();
        await expect(
            service.write({ domain: DOMAIN, from: '2026-12-18' }, NOW),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
            service.write(
                { domain: DOMAIN, from: '2026-01-01', to: '2026-12-20' },
                NOW,
            ),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('таблица не задана — ничего не ставится', async () => {
        const { service, dispatcher } = setup({ spreadsheet: '' });
        const result = await service.write({ domain: DOMAIN }, NOW);
        expect(result.status).toBe('not-configured');
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('второй клик (маркер) или запись уже ждёт — already-running', async () => {
        const marked = setup({ marker: null });
        expect(
            (await marked.service.write({ domain: DOMAIN }, NOW)).status,
        ).toBe('already-running');
        const busy = setup({
            busy: [{ data: { kind: 'write', domain: DOMAIN } }],
        });
        expect((await busy.service.write({ domain: DOMAIN }, NOW)).status).toBe(
            'already-running',
        );
        expect(busy.dispatcher.dispatch).not.toHaveBeenCalled();
        const other = setup({
            busy: [{ data: { kind: 'write', domain: 'gsirk.bitrix24.ru' } }],
        });
        expect(
            (await other.service.write({ domain: DOMAIN }, NOW)).status,
        ).toBe('queued');
    });
});
