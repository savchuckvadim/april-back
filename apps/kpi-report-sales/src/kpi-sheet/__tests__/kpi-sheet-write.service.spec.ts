import { GOOGLE_SHEETS_ERROR, GoogleSheetsError } from '@lib/google-sheets';
import { resolveReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import type { KpiSheetWriteJob } from '@lib/kpi-sheet';
import { KpiSheetWriteService } from '../services/kpi-sheet-write.service';
import type { KpiSheetBuild } from '../rows/kpi-sheet-day-rows.builder';

const DOMAIN = 'alfacentr.bitrix24.ru';
const EMAIL = 'april-bitrix@april-kpi-report.iam.gserviceaccount.com';
/** 05:00 Новосибирска 21.12. */
const NOW = new Date('2026-12-20T22:00:00.000Z');

const job = (patch: Partial<KpiSheetWriteJob> = {}): KpiSheetWriteJob => ({
    kind: 'write',
    domain: DOMAIN,
    reason: 'nightly',
    from: '2026-12-18',
    to: '2026-12-20',
    stamp: '2026-12-21',
    ...patch,
});

const BUILD: KpiSheetBuild = {
    table: {
        columns: [{ code: 'call:all', title: 'Наборов' }],
        rows: [
            {
                day: '2026-12-19',
                userId: 7,
                userName: 'Анна',
                cells: new Map([['call:all', 1]]),
            },
            {
                day: '2026-12-20',
                userId: 7,
                userName: 'Анна',
                cells: new Map([['call:all', 2]]),
            },
        ],
    },
    days: new Map([
        ['2026-12-18', { ok: false, error: 'day_not_ready' }],
        ['2026-12-19', { ok: true, rows: 1 }],
        ['2026-12-20', { ok: true, rows: 1 }],
    ]),
};

const setup = (
    options: {
        enabled?: boolean;
        spreadsheet?: string;
        lock?: boolean;
        writeError?: Error;
    } = {},
) => {
    const settings = {
        forDomain: jest.fn(() =>
            Promise.resolve(
                resolveReportSheetSettings({
                    enabled: options.enabled ?? true,
                    spreadsheet:
                        options.spreadsheet ??
                        '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
                    tabName: 'KPI',
                    todayHourly: false,
                    backfillDays: 3,
                }),
            ),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(5n)) };
    const builder = { build: jest.fn(() => Promise.resolve(BUILD)) };
    const writer = {
        write: jest.fn(() =>
            options.writeError
                ? Promise.reject(options.writeError)
                : Promise.resolve({
                      tabCreated: false,
                      updated: 1,
                      appended: 1,
                      columnsAdded: 0,
                      byDay: new Map([
                          ['2026-12-19', { updated: 1, appended: 0 }],
                          ['2026-12-20', { updated: 0, appended: 1 }],
                      ]),
                      requests: 4,
                      viaProxy: false,
                      ms: 1200,
                  }),
        ),
    };
    const client = {
        open: jest.fn(() => ({})),
        serviceAccount: jest.fn(() =>
            Promise.resolve({
                present: true,
                clientEmail: EMAIL,
                problem: null,
            }),
        ),
    };
    const syncs = {
        upsertDay: jest.fn(() => Promise.resolve()),
        setSheetWriteMark: jest.fn(() => Promise.resolve()),
    };
    const lock = { key: 'k', token: 't' };
    const locks = {
        acquire: jest.fn(() =>
            Promise.resolve(options.lock === false ? null : lock),
        ),
        release: jest.fn(() => Promise.resolve()),
    };
    const service = new KpiSheetWriteService(
        settings as never,
        portals as never,
        builder as never,
        writer as never,
        client as never,
        syncs as never,
        locks as never,
    );
    return { service, builder, writer, syncs, locks };
};

describe('KpiSheetWriteService', () => {
    it('ночная запись: строки на лист, состояние каждого дня, итог записи, замок снят', async () => {
        const { service, builder, writer, syncs, locks } = setup();
        await service.run(job(), NOW);
        expect(builder.build).toHaveBeenCalledWith(
            DOMAIN,
            ['2026-12-18', '2026-12-19', '2026-12-20'],
            '2026-12-21',
        );
        expect(writer.write).toHaveBeenCalledWith({}, 'KPI', BUILD.table);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-19',
            'sheet',
            {
                status: 'ok',
                rowsCount: 1,
                syncedAt: NOW,
                error: null,
            },
        );
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-18',
            'sheet',
            expect.objectContaining({
                status: 'error',
                rowsCount: 0,
                error: expect.stringContaining(
                    'День ещё не загружен',
                ) as string,
            }),
        );
        expect(syncs.setSheetWriteMark).toHaveBeenCalledWith(5n, '2026-12-20', {
            at: NOW.toISOString(),
            updated: 0,
            appended: 1,
            ms: 1200,
            requests: 4,
            viaProxy: false,
        });
        expect(syncs.setSheetWriteMark).toHaveBeenCalledTimes(2);
        expect(locks.release).toHaveBeenCalled();
    });

    it('Google отказал — дни с ошибкой по-русски (адрес для прав), без итога записи', async () => {
        const { service, syncs } = setup({
            writeError: new GoogleSheetsError(
                GOOGLE_SHEETS_ERROR.forbidden,
                'HTTP 403',
                403,
            ),
        });
        await service.run(job(), NOW);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-19',
            'sheet',
            expect.objectContaining({
                status: 'error',
                error: expect.stringContaining(
                    `дайте адресу ${EMAIL} права «Редактор»`,
                ) as string,
            }),
        );
        expect(syncs.setSheetWriteMark).not.toHaveBeenCalled();
    });

    it('ночь и час — только при включённой записи; кнопка — и при выключенной', async () => {
        const off = setup({ enabled: false });
        await off.service.run(job(), NOW);
        expect(off.builder.build).not.toHaveBeenCalled();
        await off.service.run(
            job({ reason: 'manual', from: undefined, to: undefined }),
            NOW,
        );
        expect(off.builder.build).toHaveBeenCalledWith(
            DOMAIN,
            ['2026-12-18', '2026-12-19', '2026-12-20'],
            '2026-12-21',
        );
    });

    it('таблица не задана или замок занят — ничего не пишется', async () => {
        const none = setup({ spreadsheet: '' });
        await none.service.run(job({ reason: 'manual' }), NOW);
        expect(none.locks.acquire).not.toHaveBeenCalled();
        const busy = setup({ lock: false });
        await busy.service.run(job(), NOW);
        expect(busy.builder.build).not.toHaveBeenCalled();
        expect(busy.locks.release).not.toHaveBeenCalled();
    });

    it('сбой сборки — замок всё равно снимается', async () => {
        const { service, builder, locks } = setup();
        builder.build.mockRejectedValueOnce(new Error('база недоступна'));
        await expect(service.run(job(), NOW)).rejects.toThrow(
            'база недоступна',
        );
        expect(locks.release).toHaveBeenCalled();
    });
});
