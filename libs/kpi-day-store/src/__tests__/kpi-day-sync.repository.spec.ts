import {
    KpiDaySyncRepository,
    parseCheckResult,
} from '../repositories/kpi-day-sync.repository';

const dbDay = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

const syncRow = (
    day: string,
    status: string,
    closedAt: Date | null = null,
) => ({
    id: `id-${day}`,
    createdAt: null,
    updatedAt: null as Date | null,
    portalId: 1n,
    day: dbDay(day),
    source: 'events',
    status,
    rowsCount: 10,
    syncedAt: new Date('2026-12-15T02:30:00Z'),
    closedAt,
    error: status === 'error' ? 'обрыв' : null,
    checkResult: null,
});

const setup = (rows: ReturnType<typeof syncRow>[] = []) => {
    const kpiDaySync = {
        upsert: jest.fn(() => Promise.resolve({})),
        findUnique: jest.fn<Promise<unknown>, unknown[]>(() =>
            Promise.resolve(rows[0] ?? null),
        ),
        findFirst: jest.fn(() =>
            Promise.resolve({ syncedAt: new Date('2026-11-01T00:00:00Z') }),
        ),
        findMany: jest.fn(() => Promise.resolve(rows)),
        update: jest.fn(() => Promise.resolve({})),
        updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    };
    return {
        repository: new KpiDaySyncRepository({ kpiDaySync } as never),
        kpiDaySync,
    };
};

describe('KpiDaySyncRepository', () => {
    it('upsert дня: новая строка с uuid; closedAt не передан — не трогается', async () => {
        const { repository, kpiDaySync } = setup();
        const syncedAt = new Date('2026-12-15T02:30:00Z');
        await repository.upsertDay(1n, '2026-12-14', 'events', {
            status: 'ok',
            rowsCount: 12,
            syncedAt,
            error: null,
        });
        expect(kpiDaySync.upsert).toHaveBeenCalledWith({
            where: {
                portalId_day_source: {
                    portalId: 1n,
                    day: dbDay('2026-12-14'),
                    source: 'events',
                },
            },
            create: expect.objectContaining({
                id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
                status: 'ok',
                rowsCount: 12,
            }) as Record<string, unknown>,
            update: {
                status: 'ok',
                rowsCount: 12,
                syncedAt,
                updatedAt: syncedAt,
                error: null,
            },
        });
    });

    it('момент попытки (updated_at) пишется отдельно от syncedAt и читается обратно', async () => {
        const { repository, kpiDaySync } = setup([
            {
                ...syncRow('2026-12-14', 'ok'),
                updatedAt: new Date('2026-12-14T12:00:00Z'),
            },
        ]);
        const syncedAt = new Date('2026-12-14T09:00:00Z');
        const attemptedAt = new Date('2026-12-14T12:00:00Z');
        await repository.upsertDay(1n, '2026-12-14', 'topup', {
            status: 'ok',
            rowsCount: 3,
            syncedAt,
            attemptedAt,
            error: null,
        });
        expect(kpiDaySync.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                update: expect.objectContaining({
                    syncedAt,
                    updatedAt: attemptedAt,
                }) as Record<string, unknown>,
            }),
        );
        const state = await repository.findDay(1n, '2026-12-14', 'topup');
        expect(state?.attemptedAt).toEqual(attemptedAt);
    });

    it('нет updated_at — момент попытки равен syncedAt', async () => {
        const { repository } = setup([syncRow('2026-12-14', 'ok')]);
        const state = await repository.findDay(1n, '2026-12-14', 'events');
        expect(state?.attemptedAt).toEqual(new Date('2026-12-15T02:30:00Z'));
    });

    it('дни без успешной загрузки: нет строки или ошибка', async () => {
        const { repository } = setup([
            syncRow('2026-12-01', 'ok'),
            syncRow('2026-12-02', 'error'),
        ]);
        expect(
            await repository.missingDays(
                1n,
                '2026-12-01',
                '2026-12-03',
                'events',
            ),
        ).toEqual(['2026-12-02', '2026-12-03']);
        expect(
            await repository.allDaysOk(
                1n,
                '2026-12-01',
                '2026-12-01',
                'events',
            ),
        ).toBe(true);
    });

    it('состояние дня читается в типы хранилища', async () => {
        const closedAt = new Date('2026-12-16T02:30:00Z');
        const { repository } = setup([syncRow('2026-12-14', 'ok', closedAt)]);
        expect(await repository.findDay(1n, '2026-12-14', 'events')).toEqual(
            expect.objectContaining({
                day: '2026-12-14',
                status: 'ok',
                rowsCount: 10,
                closedAt,
                checkResult: null,
            }),
        );
    });

    it('итог сверки пишется в строку дня и читается обратно; чужая форма — null', async () => {
        const { repository, kpiDaySync } = setup();
        const result = {
            checkedAt: '2026-12-15T06:00:00.000Z',
            from: '2026-12-14',
            to: '2026-12-14',
            matched: 3,
            matchedNonZero: 2,
            mismatched: 0,
            skipped: 1,
            notes: ['неполная выборка старого отчёта: 1'],
            sample: [],
        };
        kpiDaySync.findUnique.mockResolvedValueOnce({ checkResult: null });
        await repository.setCheckResult(1n, '2026-12-14', 'events', result);
        expect(kpiDaySync.update).toHaveBeenCalledWith({
            where: {
                portalId_day_source: {
                    portalId: 1n,
                    day: dbDay('2026-12-14'),
                    source: 'events',
                },
            },
            data: { checkResult: result },
        });
        expect(parseCheckResult(result)).toEqual(result);
        expect(parseCheckResult({ matched: 'много' })).toBeNull();
        // Итог прежнего формата (без новых полей) читается с нулями.
        expect(
            parseCheckResult({
                checkedAt: 'x',
                from: 'a',
                to: 'b',
                matched: 1,
                mismatched: 0,
                sample: [],
            }),
        ).toEqual(
            expect.objectContaining({
                matchedNonZero: 0,
                skipped: 0,
                notes: [],
            }),
        );
        expect(parseCheckResult(null)).toBeNull();
    });

    it('итог сверки и отметка пустой выгрузки друг друга не затирают', async () => {
        const { repository, kpiDaySync } = setup();
        const mark = { stored: 40, read: 0, at: '2026-12-14T23:30:00.000Z' };
        const check = {
            checkedAt: '2026-12-15T06:00:00.000Z',
            from: '2026-12-14',
            to: '2026-12-14',
            matched: 3,
            matchedNonZero: 2,
            mismatched: 0,
            skipped: 0,
            notes: [],
            sample: [],
        };
        kpiDaySync.findUnique.mockResolvedValueOnce({ checkResult: check });
        await repository.setEmptyReadMark(1n, '2026-12-14', 'events', mark);
        expect(kpiDaySync.update).toHaveBeenLastCalledWith(
            expect.objectContaining({
                data: { checkResult: { ...check, emptyReadGuard: mark } },
            }),
        );
        kpiDaySync.findUnique.mockResolvedValueOnce({
            checkResult: { ...check, emptyReadGuard: mark },
        });
        await repository.setCheckResult(1n, '2026-12-14', 'events', {
            ...check,
            matched: 5,
        });
        expect(kpiDaySync.update).toHaveBeenLastCalledWith(
            expect.objectContaining({
                data: {
                    checkResult: { ...check, matched: 5, emptyReadGuard: mark },
                },
            }),
        );
        kpiDaySync.findUnique.mockResolvedValueOnce({
            checkResult: { ...check, emptyReadGuard: mark },
        });
        await repository.setEmptyReadMark(1n, '2026-12-14', 'events', null);
        expect(kpiDaySync.update).toHaveBeenLastCalledWith(
            expect.objectContaining({ data: { checkResult: check } }),
        );
    });

    it('строки дня нет — отметка не пишется', async () => {
        const { repository, kpiDaySync } = setup();
        kpiDaySync.findUnique.mockResolvedValueOnce(null);
        await repository.setEmptyReadMark(1n, '2026-12-14', 'events', null);
        expect(kpiDaySync.update).not.toHaveBeenCalled();
    });

    it('отметка читается в состояние дня', async () => {
        const mark = { stored: 40, read: 0, at: '2026-12-14T23:30:00.000Z' };
        const { repository } = setup([
            {
                ...syncRow('2026-12-14', 'error'),
                checkResult: { emptyReadGuard: mark },
            } as never,
        ]);
        expect(
            (await repository.findDay(1n, '2026-12-14', 'events'))
                ?.emptyReadMark,
        ).toEqual(mark);
    });

    it('первый курсор дочитки — самая ранняя удачная полная загрузка', async () => {
        const { repository, kpiDaySync } = setup();
        expect(await repository.earliestSyncedAt(1n, 'events')).toEqual(
            new Date('2026-11-01T00:00:00Z'),
        );
        expect(kpiDaySync.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    source: 'events',
                    status: 'ok',
                }) as object,
                orderBy: { syncedAt: 'asc' },
            }),
        );
    });
    it('запись в Google-таблицу: свой источник sheet, итог записи — рядом с прочими частями JSON', async () => {
        const { repository, kpiDaySync } = setup();
        const mark = {
            at: '2026-12-21T00:30:00.000Z',
            updated: 18,
            appended: 2,
            ms: 4200,
            requests: 4,
            viaProxy: false,
            spreadsheetId: '1-test-file',
            tabName: 'April: данные',
        };
        const guard = { stored: 1, read: 0, at: '2026-12-20T00:00:00.000Z' };
        kpiDaySync.findUnique.mockResolvedValueOnce({
            checkResult: { emptyReadGuard: guard },
        });
        await repository.setSheetWriteMark(1n, '2026-12-20', mark);
        expect(kpiDaySync.update).toHaveBeenLastCalledWith({
            where: {
                portalId_day_source: {
                    portalId: 1n,
                    day: dbDay('2026-12-20'),
                    source: 'sheet',
                },
            },
            data: { checkResult: { emptyReadGuard: guard, sheetWrite: mark } },
        });
    });

    it('строка sheet читается как sheet (не подменяется на events), итог записи — в состоянии', async () => {
        const mark = {
            at: '2026-12-21T00:30:00.000Z',
            updated: 1,
            appended: 0,
            ms: 900,
            requests: 3,
            viaProxy: true,
            spreadsheetId: '1-test-file',
            tabName: 'April: данные',
        };
        const { repository } = setup([
            {
                ...syncRow('2026-12-20', 'ok'),
                source: 'sheet',
                checkResult: { sheetWrite: mark },
            } as never,
        ]);
        const state = await repository.findDay(1n, '2026-12-20', 'sheet');
        expect(state?.source).toBe('sheet');
        expect(state?.sheetWrite).toEqual(mark);
        expect(state?.checkResult).toBeNull();
    });

    it('итог записи без таблицы и листа (записан до хранения цели) — пустые строки', async () => {
        const mark = {
            at: '2026-12-21T00:30:00.000Z',
            updated: 1,
            appended: 0,
            ms: 900,
            requests: 3,
            viaProxy: true,
        };
        const { repository } = setup([
            {
                ...syncRow('2026-12-20', 'ok'),
                source: 'sheet',
                checkResult: { sheetWrite: mark },
            } as never,
        ]);
        const state = await repository.findDay(1n, '2026-12-20', 'sheet');
        expect(state?.sheetWrite).toEqual({
            ...mark,
            spreadsheetId: '',
            tabName: '',
        });
    });

    it('у строк хранилища поля итога записи нет', async () => {
        const { repository } = setup([syncRow('2026-12-14', 'ok')]);
        const state = await repository.findDay(1n, '2026-12-14', 'events');
        expect(state).not.toHaveProperty('sheetWrite');
    });

    it('последняя строка источника по дню: по дню, затем по попытке; статус — по желанию', async () => {
        const { repository, kpiDaySync } = setup();
        kpiDaySync.findFirst.mockResolvedValueOnce({
            ...syncRow('2026-12-20', 'ok'),
            source: 'sheet',
        } as never);
        const state = await repository.findLatest(1n, 'sheet', {
            status: 'ok',
            by: 'day',
        });
        expect(state?.day).toBe('2026-12-20');
        expect(kpiDaySync.findFirst).toHaveBeenLastCalledWith({
            where: { portalId: 1n, source: 'sheet', status: 'ok' },
            orderBy: [{ day: 'desc' }, { updatedAt: 'desc' }],
        });
        kpiDaySync.findFirst.mockResolvedValueOnce(null as never);
        expect(
            await repository.findLatest(1n, 'sheet', { by: 'day' }),
        ).toBeNull();
        expect(kpiDaySync.findFirst).toHaveBeenLastCalledWith(
            expect.objectContaining({
                where: { portalId: 1n, source: 'sheet' },
            }),
        );
    });

    it('последняя строка источника по попытке: по моменту попытки, затем по дню', async () => {
        const { repository, kpiDaySync } = setup();
        kpiDaySync.findFirst.mockResolvedValueOnce({
            ...syncRow('2026-12-18', 'error'),
            source: 'sheet',
        } as never);
        const state = await repository.findLatest(1n, 'sheet', {
            status: 'error',
            by: 'attempt',
        });
        expect(state?.day).toBe('2026-12-18');
        expect(kpiDaySync.findFirst).toHaveBeenLastCalledWith({
            where: { portalId: 1n, source: 'sheet', status: 'error' },
            orderBy: [{ updatedAt: 'desc' }, { day: 'desc' }],
        });
    });
});
