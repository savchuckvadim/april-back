import { resolveReportSheetSettings } from '@lib/portal-lib/store/app-settings';
import type { KpiDaySyncState } from '@lib/kpi-day-store';
import { KPI_SHEET_STATUS_NOTE } from '../constants/kpi-sheet-messages.const';
import { KpiSheetStatusService } from '../services/kpi-sheet-status.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const OTHER_ID = '1ZzZzTestFileZzZzZzZzZzZzZzZzZzZzZzZz';

const sheetSettings = resolveReportSheetSettings({
    enabled: true,
    spreadsheet: SHEET_ID,
    tabName: '',
    todayHourly: false,
    backfillDays: 3,
});
const TAB = sheetSettings.tabName;

interface StateOptions {
    error?: string | null;
    /** Момент попытки (ISO); по умолчанию — вечер дня. */
    attemptedAt?: string;
    spreadsheetId?: string;
    tabName?: string;
    /** У ошибки — прежняя удачная запись (строки и метка остаются). */
    writtenBefore?: boolean;
}

const state = (
    day: string,
    status: 'ok' | 'error',
    options: StateOptions = {},
): KpiDaySyncState => {
    const writtenAt = `${day}T22:30:00.000Z`;
    const written = status === 'ok' || options.writtenBefore === true;
    return {
        day,
        source: 'sheet',
        status,
        rowsCount: written ? 20 : 0,
        syncedAt: written ? new Date(writtenAt) : null,
        attemptedAt: new Date(options.attemptedAt ?? writtenAt),
        closedAt: null,
        error: options.error ?? null,
        checkResult: null,
        emptyReadMark: null,
        sheetWrite: written
            ? {
                  at: writtenAt,
                  updated: 18,
                  appended: 2,
                  ms: 3000,
                  requests: 4,
                  viaProxy: false,
                  spreadsheetId: options.spreadsheetId ?? SHEET_ID,
                  tabName: options.tabName ?? TAB,
              }
            : null,
    };
};

interface Latest {
    /** Последний удачный по дню. */
    okByDay: KpiDaySyncState | null;
    /** Последний удачный по попытке; не задан — как по дню. */
    okByAttempt?: KpiDaySyncState | null;
    /** Последняя ошибка по попытке. */
    error: KpiDaySyncState | null;
}

const okOf = (latest: Latest, by: 'day' | 'attempt') =>
    by === 'attempt' && latest.okByAttempt !== undefined
        ? latest.okByAttempt
        : latest.okByDay;

const setup = (latest: Latest, range: KpiDaySyncState[] = []) => {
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
        listRange: jest.fn(() => Promise.resolve(range)),
        findLatest: jest.fn(
            (
                _id: bigint,
                _source: string,
                options: { status?: string; by: 'day' | 'attempt' },
            ) =>
                Promise.resolve(
                    options.status === 'error'
                        ? latest.error
                        : okOf(latest, options.by),
                ),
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

const NONE: Latest = { okByDay: null, error: null };

describe('KpiSheetStatusService', () => {
    it('дни периода: записан, ошибка, не писался; ключ и прокси; сводка', async () => {
        const { service, syncs } = setup(NONE, [
            state('2026-12-19', 'ok'),
            state('2026-12-20', 'error', { error: 'День ещё не загружен' }),
        ]);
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
        expect(status.days[1].note).toBeNull();
        expect(status.days[2].error).toBe('День ещё не загружен');
        expect(status.days[2].syncedAt).toBeNull();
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

    it('ошибка после удачной записи: syncedAt и итог — от удачной, attemptedAt — попытка, строки на листе остаются', async () => {
        const { service } = setup(NONE, [
            state('2026-12-20', 'error', {
                error: 'Нет доступа к файлу',
                attemptedAt: '2026-12-22T22:30:00.000Z',
                writtenBefore: true,
            }),
        ]);
        const status = await service.status(DOMAIN, '2026-12-20', '2026-12-20');
        expect(status.days[0]).toEqual(
            expect.objectContaining({
                status: 'error',
                rowsCount: 20,
                syncedAt: '2026-12-20T22:30:00.000Z',
                attemptedAt: '2026-12-22T22:30:00.000Z',
                error: 'Нет доступа к файлу',
                note: null,
            }),
        );
        expect(status.days[0].write?.at).toBe('2026-12-20T22:30:00.000Z');
        expect(status.summary.rows).toBe(20);
    });

    it('день записан в другой файл или лист — для текущей таблицы «не писался» с пометкой', async () => {
        const { service } = setup(NONE, [
            state('2026-12-18', 'ok', { spreadsheetId: OTHER_ID }),
            state('2026-12-19', 'ok', { tabName: 'Тест' }),
            state('2026-12-20', 'ok'),
        ]);
        const status = await service.status(DOMAIN, '2026-12-18', '2026-12-20');
        expect(status.days.map(day => day.status)).toEqual([
            'missing',
            'missing',
            'ok',
        ]);
        expect(status.days[0].note).toBe(KPI_SHEET_STATUS_NOTE.otherTarget);
        expect(status.days[1].note).toBe(KPI_SHEET_STATUS_NOTE.otherTarget);
        expect(status.days[0].write?.spreadsheetId).toBe(OTHER_ID);
        expect(status.summary).toEqual({
            ok: 1,
            error: 0,
            missing: 2,
            rows: 20,
        });
    });

    it('метка без таблицы (до хранения цели) — не «другой файл»', async () => {
        const { service } = setup(NONE, [
            state('2026-12-20', 'ok', { spreadsheetId: '', tabName: '' }),
        ]);
        const status = await service.status(DOMAIN, '2026-12-20', '2026-12-20');
        expect(status.days[0].status).toBe('ok');
        expect(status.days[0].note).toBeNull();
    });

    it('период шире 400 дней — 400', async () => {
        const { service } = setup(NONE);
        await expect(
            service.status(DOMAIN, '2024-01-01', '2026-12-20'),
        ).rejects.toThrow('Период шире 400 дней');
    });

    it('список: неустранённые ошибки за 31 день — число и самая свежая; окно по местному дню портала', async () => {
        const night = '2026-12-23T00:30:00.000Z';
        const { service, syncs } = setup(
            {
                okByDay: state('2026-12-22', 'ok', { attemptedAt: night }),
                error: null,
            },
            [
                state('2026-12-18', 'error', {
                    error: 'нет доступа',
                    attemptedAt: '2026-12-19T00:30:00.000Z',
                }),
                state('2026-12-20', 'error', {
                    error: 'День не готов',
                    attemptedAt: night,
                }),
                state('2026-12-21', 'ok', { attemptedAt: night }),
                state('2026-12-22', 'ok', { attemptedAt: night }),
            ],
        );
        // 23.12 08:00 Новосибирска.
        const [item] = (await service.list(new Date(night))).portals;
        expect(item).toEqual(
            expect.objectContaining({
                portalId: 12,
                domain: DOMAIN,
                lastWrittenDay: '2026-12-22',
                lastWrittenNote: null,
                errorDays: 2,
                lastError: {
                    day: '2026-12-20',
                    at: night,
                    error: 'День не готов',
                },
            }),
        );
        expect(syncs.listRange).toHaveBeenCalledWith(
            12n,
            '2026-11-23',
            '2026-12-23',
            'sheet',
        );
        expect(syncs.findLatest).toHaveBeenCalledWith(12n, 'sheet', {
            status: 'ok',
            by: 'day',
        });
    });

    it('список: удачная запись ДРУГОГО дня позже не гасит ошибку дня — день не записан, пока сам не записан', async () => {
        const { service } = setup(
            {
                okByDay: state('2026-12-21', 'ok', {
                    attemptedAt: '2026-12-22T02:00:00.000Z',
                }),
                error: null,
            },
            [
                state('2026-12-20', 'error', {
                    error: 'День не готов',
                    attemptedAt: '2026-12-21T00:30:00.000Z',
                }),
                state('2026-12-21', 'ok', {
                    attemptedAt: '2026-12-22T02:00:00.000Z',
                }),
            ],
        );
        const [item] = (
            await service.list(new Date('2026-12-22T03:00:00.000Z'))
        ).portals;
        expect(item.errorDays).toBe(1);
        expect(item.lastError?.day).toBe('2026-12-20');
    });

    it('список: ошибок в окне нет — 0 и null', async () => {
        const { service } = setup(
            { okByDay: state('2026-12-20', 'ok'), error: null },
            [state('2026-12-20', 'ok')],
        );
        const [item] = (
            await service.list(new Date('2026-12-21T03:00:00.000Z'))
        ).portals;
        expect(item.errorDays).toBe(0);
        expect(item.lastError).toBeNull();
    });

    it('список: последний день записан в другой файл — пометка', async () => {
        const { service } = setup({
            okByDay: state('2026-12-20', 'ok', { spreadsheetId: OTHER_ID }),
            error: null,
        });
        const [item] = (await service.list()).portals;
        expect(item.lastWrittenDay).toBe('2026-12-20');
        expect(item.lastWrittenNote).toBe(KPI_SHEET_STATUS_NOTE.otherTarget);
        expect(item.errorDays).toBe(0);
        expect(item.lastError).toBeNull();
    });
});
