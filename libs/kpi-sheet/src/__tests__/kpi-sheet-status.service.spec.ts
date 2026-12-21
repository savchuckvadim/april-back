import { resolveReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import type { KpiDaySyncState } from '@lib/kpi-day-store';
import { KpiSheetStatusService } from '../services/kpi-sheet-status.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

const state = (
    day: string,
    status: 'ok' | 'error',
    error: string | null = null,
): KpiDaySyncState => ({
    day,
    source: 'sheet',
    status,
    rowsCount: status === 'ok' ? 20 : 0,
    syncedAt: new Date(`${day}T22:30:00.000Z`),
    attemptedAt: new Date(`${day}T22:30:00.000Z`),
    closedAt: null,
    error,
    checkResult: null,
    emptyReadMark: null,
    sheetWrite:
        status === 'ok'
            ? {
                  at: `${day}T22:30:00.000Z`,
                  updated: 18,
                  appended: 2,
                  ms: 3000,
                  requests: 4,
                  viaProxy: false,
              }
            : null,
});

const sheetSettings = resolveReportSheetSettings({
    enabled: true,
    spreadsheet: SHEET_ID,
    tabName: '',
    todayHourly: false,
    backfillDays: 3,
});

const setup = (latest: {
    ok: KpiDaySyncState | null;
    error: KpiDaySyncState | null;
}) => {
    const settings = {
        forDomain: jest.fn(() => Promise.resolve(sheetSettings)),
        dependencies: jest.fn(() =>
            Promise.resolve({ storeEnabled: true, plansByDay: false }),
        ),
        listConfigured: jest.fn(() =>
            Promise.resolve([
                { portalId: 12, domain: DOMAIN, settings: sheetSettings },
            ]),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(12n)) };
    const syncs = {
        listRange: jest.fn(() =>
            Promise.resolve([
                state('2026-12-19', 'ok'),
                state('2026-12-20', 'error', 'День ещё не загружен'),
            ]),
        ),
        findLatestDay: jest.fn(
            (_id: bigint, _source: string, status?: string) =>
                Promise.resolve(status === 'ok' ? latest.ok : latest.error),
        ),
    };
    const client = {
        serviceAccount: jest.fn(() =>
            Promise.resolve({
                present: false,
                clientEmail: null,
                problem: null,
            }),
        ),
        viaProxy: jest.fn(() => true),
    };
    return {
        service: new KpiSheetStatusService(
            settings as never,
            portals as never,
            syncs as never,
            client as never,
        ),
        syncs,
    };
};

describe('KpiSheetStatusService', () => {
    it('дни периода: записан, ошибка, не писался; ключ и прокси; сводка', async () => {
        const { service, syncs } = setup({ ok: null, error: null });
        const status = await service.status(DOMAIN, '2026-12-18', '2026-12-20');
        expect(syncs.listRange).toHaveBeenCalledWith(
            12n,
            '2026-12-18',
            '2026-12-20',
            'sheet',
        );
        expect(status.days.map(day => day.status)).toEqual([
            'missing',
            'ok',
            'error',
        ]);
        expect(status.days[1].write?.appended).toBe(2);
        expect(status.days[2].error).toBe('День ещё не загружен');
        expect(status.summary).toEqual({
            ok: 1,
            error: 1,
            missing: 1,
            rows: 20,
        });
        expect(status).toEqual(
            expect.objectContaining({
                keyPresent: false,
                serviceAccountEmail: null,
                viaProxy: true,
                storeEnabled: true,
                plansByDay: false,
            }),
        );
        expect(status.settings.spreadsheetUrl).toBe(
            `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`,
        );
    });

    it('период шире 400 дней — 400', async () => {
        const { service } = setup({ ok: null, error: null });
        await expect(
            service.status(DOMAIN, '2024-01-01', '2026-12-20'),
        ).rejects.toThrow('Период шире 400 дней');
    });

    it('список: последняя ошибка — только если после неё не записан более поздний день', async () => {
        const stale = setup({
            ok: state('2026-12-20', 'ok'),
            error: state('2026-12-18', 'error', 'нет доступа'),
        });
        const [item] = (await stale.service.list()).portals;
        expect(item).toEqual(
            expect.objectContaining({
                portalId: 12,
                domain: DOMAIN,
                lastWrittenDay: '2026-12-20',
                lastError: null,
            }),
        );
        const fresh = setup({
            ok: state('2026-12-18', 'ok'),
            error: state('2026-12-20', 'error', 'нет доступа'),
        });
        const [failed] = (await fresh.service.list()).portals;
        expect(failed.lastError).toEqual({
            day: '2026-12-20',
            at: '2026-12-20T22:30:00.000Z',
            error: 'нет доступа',
        });
    });
});
