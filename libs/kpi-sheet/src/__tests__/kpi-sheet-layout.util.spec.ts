import { googleSerialDay, toGoogleCell } from '../lib/kpi-sheet-cells.util';
import { planKpiSheetWrite } from '../lib/kpi-sheet-layout.util';
import type { KpiSheetTable } from '../types/kpi-sheet-table.type';

const FIXED_CODES = ['sheet:key', 'sheet:day', 'sheet:manager'];
const FIXED_TITLES = ['Ключ строки (служебная)', 'Дата', 'Менеджер'];

const table = (keys: [string, number][]): KpiSheetTable => ({
    columns: [{ code: 'call:all', title: 'Наборов номера' }],
    rows: keys.map(([day, userId]) => ({
        day,
        userId,
        userName: 'Анна Тестова',
        cells: new Map([['call:all', 5]]),
    })),
});

describe('planKpiSheetWrite', () => {
    it('пустой лист (шапку стёрли) — постоянные колонки с A, всё дописывается', () => {
        const plan = planKpiSheetWrite(
            { header: [], keys: [] },
            table([['2026-12-20', 7]]),
        );
        expect(plan.width).toBe(4);
        expect(plan.codes).toEqual([...FIXED_CODES, 'call:all']);
        expect(plan.labels).toEqual([...FIXED_TITLES, 'Наборов номера']);
        expect(plan.appends).toEqual([
            {
                day: '2026-12-20',
                values: [
                    '2026-12-20|7',
                    googleSerialDay('2026-12-20'),
                    'Анна Тестова',
                    5,
                ],
            },
        ]);
        expect(plan.updates).toEqual([]);
    });

    it('ключ на листе дважды (дубль руками) — обновляются обе строки, строка дня одна', () => {
        const plan = planKpiSheetWrite(
            {
                header: [FIXED_TITLES, FIXED_CODES],
                keys: [
                    ['2026-12-20|7'],
                    [],
                    ['2026-12-20|7'],
                    ['2026-12-20|8'],
                ],
            },
            table([
                ['2026-12-20', 7],
                ['2026-12-20', 9],
            ]),
        );
        expect(plan.updates.map(update => update.row)).toEqual([3, 5]);
        expect(plan.appends).toHaveLength(1);
        expect(plan.byDay.get('2026-12-20')).toEqual({
            updated: 1,
            appended: 1,
        });
    });

    it('удаляются только строки с корректным ключом «день|id»: текст-день без id и «день|abc» не трогаются', () => {
        const plan = planKpiSheetWrite(
            {
                header: [FIXED_TITLES, FIXED_CODES],
                keys: [
                    ['2026-12-20|7'],
                    ['2026-12-20'],
                    ['2026-12-20|abc'],
                    ['2026-12-20|8'],
                    ['2026-12-20|8|x'],
                ],
            },
            table([['2026-12-20', 7]]),
        );
        // Лишняя «наша» строка одна: 2026-12-20|8 (пятая строка листа).
        expect(plan.removals).toEqual([6]);
    });

    it('повтор строки в таблице — одна запись', () => {
        const plan = planKpiSheetWrite(
            { header: [FIXED_TITLES, FIXED_CODES], keys: [] },
            table([
                ['2026-12-20', 7],
                ['2026-12-20', 7],
            ]),
        );
        expect(plan.appended).toBe(1);
    });

    it('новые коды — не левее первой свободной колонки (данные клиента без подписи)', () => {
        const plan = planKpiSheetWrite(
            {
                header: [FIXED_TITLES, FIXED_CODES],
                keys: [['2026-12-20|7']],
                minFreeColumn: 6,
            },
            table([['2026-12-20', 7]]),
        );
        expect(plan.columnIndex.get('call:all')).toBe(6);
        expect(plan.width).toBe(7);
        expect(plan.codes.slice(3, 6)).toEqual([null, null, null]);
    });

    it('шапка есть, а в A2 чужой код — ошибка раскладки', () => {
        expect(() =>
            planKpiSheetWrite(
                { header: [['Дата'], ['sheet:day']], keys: [] },
                table([['2026-12-20', 7]]),
            ),
        ).toThrow('колонку ключей сдвинули');
    });

    it('null в ячейке — в обновлении null (не трогать), в новой строке — пусто', () => {
        const plan = planKpiSheetWrite(
            { header: [FIXED_TITLES, FIXED_CODES], keys: [['2026-12-20|7']] },
            {
                columns: [{ code: 'call:all', title: 'Наборов номера' }],
                rows: [7, 8].map(userId => ({
                    day: '2026-12-20',
                    userId,
                    userName: 'Анна Тестова',
                    cells: new Map<string, number | string | null>([
                        ['call:all', null],
                    ]),
                })),
            },
        );
        expect(plan.updates[0].values[3]).toBeNull();
        expect(plan.appends[0].values[3]).toBeNull();
    });

    it('даты строк переданы и не совпали с днями ключей — стоп (п. 21)', () => {
        expect(() =>
            planKpiSheetWrite(
                {
                    header: [FIXED_TITLES, FIXED_CODES],
                    keys: [['2026-12-20|7'], ['2026-12-21|7']],
                    dates: [
                        googleSerialDay('2026-12-21'),
                        googleSerialDay('2026-12-20'),
                    ],
                },
                table([['2026-12-20', 7]]),
            ),
        ).toThrow('«Дата» не совпадает с днём ключа: 2');
    });
});

describe('ячейки листа', () => {
    it('дата — серийный номер Google', () => {
        expect(googleSerialDay('1899-12-31')).toBe(1);
        expect(googleSerialDay('2026-01-01')).toBe(46023);
        expect(googleSerialDay('2026-12-20')).toBe(46376);
    });

    it('новые ячейки: числа, текст без формул, пусто (формат даты — у колонки, не у ячейки)', () => {
        expect(toGoogleCell(46376)).toEqual({
            userEnteredValue: { numberValue: 46376 },
        });
        expect(toGoogleCell(0)).toEqual({
            userEnteredValue: { numberValue: 0 },
        });
        expect(toGoogleCell('=SUM(A1)')).toEqual({
            userEnteredValue: { stringValue: '=SUM(A1)' },
        });
        expect(toGoogleCell('')).toEqual({});
        expect(toGoogleCell(null)).toEqual({});
    });
});
