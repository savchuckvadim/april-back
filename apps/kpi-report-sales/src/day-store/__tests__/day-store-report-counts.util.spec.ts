import {
    compareReportCounts,
    formatCheckLine,
    skipNotes,
    toCheckResult,
    type DayStoreReportCounts,
} from '../lib/day-store-report-counts.util';

const counts = (
    users: Record<string, Record<string, number>>,
): DayStoreReportCounts => ({ users });

const NO_SKIP = { cells: new Set<string>(), columns: new Set<string>() };

describe('compareReportCounts', () => {
    it('совпадения, ненулевые совпадения и расхождения «сотрудник × колонка»', () => {
        const result = compareReportCounts(
            counts({
                '7': { call_done: 5, call_plan: 0 },
                '8': { call_done: 1 },
            }),
            counts({
                '7': { call_done: 4, call_plan: 0 },
                '8': { call_done: 1 },
            }),
            NO_SKIP,
        );
        expect(result).toEqual({
            matched: 2,
            matchedNonZero: 1,
            mismatched: 1,
            skipped: { truncated: 0, columns: 0 },
            sample: ['сотрудник 7 call_done: 5 → 4'],
        });
    });

    it('«Просрочено (задачи)», неполные ячейки и исключённые колонки не сравниваются', () => {
        const result = compareReportCounts(
            counts({
                '7': { tasks_overdue: 3, call_done: 9, call_due: 4 },
            }),
            counts({ '7': { tasks_overdue: 0, call_done: 1, call_due: 0 } }),
            { cells: new Set(['7:call_done']), columns: new Set(['call_due']) },
        );
        expect(result).toEqual(
            expect.objectContaining({
                matched: 0,
                mismatched: 0,
                skipped: { truncated: 1, columns: 1 },
            }),
        );
    });

    it('пустое хранилище: всё ненулевое — расхождения, образцов не больше предела', () => {
        const all = Object.fromEntries(
            Array.from({ length: 15 }, (_, index) => [`c${index}`, 1]),
        );
        const result = compareReportCounts(
            counts({ '7': all }),
            counts({}),
            NO_SKIP,
            10,
        );
        expect(result.mismatched).toBe(15);
        expect(result.sample).toHaveLength(10);
    });

    it('строка журнала: совпало N (из них ненулевых K), расхождений M, пропущено S (причины)', () => {
        const comparison = {
            matched: 3,
            matchedNonZero: 2,
            mismatched: 1,
            skipped: { truncated: 2, columns: 4 },
            sample: ['сотрудник 7 a: 1 → 0'],
        };
        const notes = skipNotes(comparison, ['«К исполнению» не сверялось']);
        const period = { from: '2026-12-14', to: '2026-12-14' };
        expect(
            formatCheckLine('a.bitrix24.ru', period, comparison, notes),
        ).toBe(
            '[day-store check] a.bitrix24.ru 2026-12-14…2026-12-14: совпало 3 ' +
                '(из них ненулевых 2), расхождений 1, пропущено 6 ' +
                '(«К исполнению» не сверялось; неполная выборка старого отчёта: 2), ' +
                'первые 1: сотрудник 7 a: 1 → 0',
        );
        expect(
            toCheckResult(
                comparison,
                period,
                notes,
                new Date('2026-12-15T06:00:00Z'),
            ),
        ).toEqual({
            checkedAt: '2026-12-15T06:00:00.000Z',
            from: '2026-12-14',
            to: '2026-12-14',
            matched: 3,
            matchedNonZero: 2,
            mismatched: 1,
            skipped: 6,
            notes,
            sample: ['сотрудник 7 a: 1 → 0'],
        });
    });
});
