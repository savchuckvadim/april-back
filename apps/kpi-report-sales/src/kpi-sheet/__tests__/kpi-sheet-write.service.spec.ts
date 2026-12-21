import { GOOGLE_SHEETS_ERROR, GoogleSheetsError } from '@lib/google-sheets';
import { resolveReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import type { KpiDaySyncState } from '@lib/kpi-day-store';
import type { KpiSheetWriteJob } from '@lib/kpi-sheet';
import {
    kpiSheetPortalLockKey,
    kpiSheetTargetLockKey,
} from '../constants/kpi-sheet-app.const';
import { KpiSheetDeferredError } from '../lib/kpi-sheet-deferred.error';
import type { KpiSheetBuild } from '../rows/kpi-sheet-day-rows.builder';
import { KpiSheetDayStateRecorder } from '../services/kpi-sheet-day-state.recorder';
import { KpiSheetWriteService } from '../services/kpi-sheet-write.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const EMAIL = 'april-bitrix@april-kpi-report.iam.gserviceaccount.com';
const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
/** 05:00 Новосибирска 21.12. */
const NOW = new Date('2026-12-20T22:00:00.000Z');
const EARLIER = new Date('2026-12-19T22:00:00.000Z');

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
    retry: null,
};

/** Прежняя удачная запись дня (строки и момент остаются при ошибке). */
const previous: Partial<KpiDaySyncState> = {
    status: 'ok',
    rowsCount: 18,
    syncedAt: EARLIER,
};

const setup = (
    options: {
        enabled?: boolean;
        spreadsheet?: string;
        /** Какой по счёту замок занят (0 — портал, 1 — цель). */
        busyLock?: number;
        writeError?: Error;
    } = {},
) => {
    const settings = {
        forDomain: jest.fn(() =>
            Promise.resolve(
                resolveReportSheetSettings({
                    enabled: options.enabled ?? true,
                    spreadsheet: options.spreadsheet ?? SHEET_ID,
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
        findDay: jest.fn(() => Promise.resolve(previous)),
    };
    let taken = 0;
    const locks = {
        acquire: jest.fn((key: string) => {
            const index = taken;
            taken += 1;
            return Promise.resolve(
                index === options.busyLock ? null : { key, token: `t${index}` },
            );
        }),
        release: jest.fn(() => Promise.resolve()),
    };
    const deferral = { defer: jest.fn(() => Promise.resolve()) };
    const service = new KpiSheetWriteService(
        settings as never,
        portals as never,
        builder as never,
        writer as never,
        client as never,
        new KpiSheetDayStateRecorder(syncs as never),
        locks as never,
        deferral as never,
    );
    return { service, builder, writer, syncs, locks, deferral };
};

describe('KpiSheetWriteService', () => {
    it('ночная запись: замки портала и цели, строки на лист, состояние дней, итог записи с целью, замки сняты', async () => {
        const { service, builder, writer, syncs, locks } = setup();
        await service.run(job(), NOW);
        expect(locks.acquire.mock.calls.map(([key]) => key)).toEqual([
            kpiSheetPortalLockKey(DOMAIN),
            kpiSheetTargetLockKey(SHEET_ID, 'KPI'),
        ]);
        expect(builder.build).toHaveBeenCalledWith(
            DOMAIN,
            ['2026-12-18', '2026-12-19', '2026-12-20'],
            '2026-12-21',
            NOW,
            { retryFailedTopUp: true },
        );
        expect(writer.write).toHaveBeenCalledWith(
            {},
            'KPI',
            BUILD.table,
            DOMAIN,
        );
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-19',
            'sheet',
            {
                status: 'ok',
                rowsCount: 1,
                syncedAt: NOW,
                attemptedAt: NOW,
                error: null,
            },
        );
        // Не готовый день — ошибка; прежние строки и момент удачной записи — как были.
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-18',
            'sheet',
            {
                status: 'error',
                rowsCount: 18,
                syncedAt: EARLIER,
                attemptedAt: NOW,
                error: expect.stringContaining(
                    'День ещё не загружен',
                ) as string,
            },
        );
        expect(syncs.setSheetWriteMark).toHaveBeenCalledWith(5n, '2026-12-20', {
            at: NOW.toISOString(),
            updated: 0,
            appended: 1,
            ms: 1200,
            requests: 4,
            viaProxy: false,
            spreadsheetId: SHEET_ID,
            tabName: 'KPI',
        });
        expect(syncs.setSheetWriteMark).toHaveBeenCalledTimes(2);
        expect(locks.release).toHaveBeenCalledTimes(2);
    });

    it('Google отказал — дни с ошибкой по-русски (адрес для прав), без итога записи, прежняя запись цела', async () => {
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
                rowsCount: 18,
                syncedAt: EARLIER,
                attemptedAt: NOW,
                error: expect.stringContaining(
                    `дайте адресу ${EMAIL} права «Редактор»`,
                ) as string,
            }),
        );
        expect(syncs.setSheetWriteMark).not.toHaveBeenCalled();
    });

    it('первая же запись дня не прошла — syncedAt null, строк 0', async () => {
        const { service, syncs } = setup({
            writeError: new GoogleSheetsError(
                GOOGLE_SHEETS_ERROR.notFound,
                'x',
                404,
            ),
        });
        syncs.findDay.mockResolvedValue(null as never);
        await service.run(job(), NOW);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-20',
            'sheet',
            expect.objectContaining({
                status: 'error',
                rowsCount: 0,
                syncedAt: null,
                attemptedAt: NOW,
            }),
        );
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
            NOW,
            { retryFailedTopUp: true },
        );
    });

    it('таблица не задана — ни замков, ни записи', async () => {
        const none = setup({ spreadsheet: '' });
        await none.service.run(job({ reason: 'manual' }), NOW);
        expect(none.locks.acquire).not.toHaveBeenCalled();
        expect(none.deferral.defer).not.toHaveBeenCalled();
    });

    it.each([0, 1])(
        'замок %s занят — джоба откладывается (не теряется), взятые замки сняты',
        async busyLock => {
            const { service, builder, locks, deferral } = setup({ busyLock });
            await service.run(job(), NOW);
            expect(builder.build).not.toHaveBeenCalled();
            expect(deferral.defer).toHaveBeenCalledWith(
                job(),
                ['2026-12-18', '2026-12-19', '2026-12-20'],
                'лист или портал пишет другая задача',
                NOW,
            );
            expect(locks.release).toHaveBeenCalledTimes(busyLock);
        },
    );

    it('хранилище занято перечиткой — откладывается с причиной, замки сняты, состояние дней не пишется', async () => {
        const { service, builder, deferral, locks, syncs } = setup();
        builder.build.mockRejectedValueOnce(
            new KpiSheetDeferredError('хранилище перечитывается'),
        );
        await service.run(job(), NOW);
        expect(deferral.defer).toHaveBeenCalledWith(
            job(),
            ['2026-12-18', '2026-12-19', '2026-12-20'],
            'хранилище перечитывается',
            NOW,
        );
        expect(syncs.upsertDay).not.toHaveBeenCalled();
        expect(locks.release).toHaveBeenCalledTimes(2);
    });

    it('сбой сборки — замки всё равно снимаются', async () => {
        const { service, builder, locks } = setup();
        builder.build.mockRejectedValueOnce(new Error('база недоступна'));
        await expect(service.run(job(), NOW)).rejects.toThrow(
            'база недоступна',
        );
        expect(locks.release).toHaveBeenCalledTimes(2);
    });

    it('ежечасная сегодняшняя строка — без повтора при неудачной дочитке (повторит следующий час)', async () => {
        const { service, builder } = setup();
        await service.run(
            job({
                reason: 'today',
                from: '2026-12-21',
                to: '2026-12-21',
                stamp: '2026-12-21:10',
            }),
            new Date('2026-12-21T03:30:00.000Z'),
        );
        expect(builder.build).toHaveBeenCalledWith(
            DOMAIN,
            ['2026-12-21'],
            '2026-12-21',
            new Date('2026-12-21T03:30:00.000Z'),
            { retryFailedTopUp: false },
        );
    });

    it('дочитка не удалась (кнопка по старым дням) — готовое записано, остальные дни — повтор джобы с кодом «дочитка не удалась»', async () => {
        const { service, builder, writer, deferral, syncs } = setup();
        const retry = {
            days: ['2026-12-18'],
            reason: 'дочитка (events) — partial',
        };
        builder.build.mockResolvedValueOnce({
            ...BUILD,
            days: new Map([
                ['2026-12-18', { ok: false, error: 'store_top_up_failed' }],
                ['2026-12-19', { ok: true, rows: 1 }],
                ['2026-12-20', { ok: true, rows: 1 }],
            ]),
            retry,
        } as KpiSheetBuild);
        const manual = job({ reason: 'manual' });
        await service.run(manual, NOW);
        expect(writer.write).toHaveBeenCalled();
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-18',
            'sheet',
            expect.objectContaining({
                status: 'error',
                error: expect.stringContaining(
                    'Дочитка хранилища показателей не удалась',
                ) as string,
            }),
        );
        expect(deferral.defer).toHaveBeenCalledWith(
            manual,
            ['2026-12-18'],
            'дочитка (events) — partial',
            NOW,
            'store_top_up_failed',
        );
    });
});
