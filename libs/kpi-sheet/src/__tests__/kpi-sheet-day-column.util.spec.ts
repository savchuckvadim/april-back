import { googleSerialDay } from '../lib/kpi-sheet-cells.util';
import {
    kpiSheetDayColumnBackfill,
    kpiSheetDayColumnRestored,
} from '../lib/kpi-sheet-day-column.util';
import { planKpiSheetWrite } from '../lib/kpi-sheet-layout.util';
import type { KpiSheetTable } from '../types/kpi-sheet-table.type';

const SHEET_ID = 42;
/** Шапка без «Дата»: клиент удалил колонку B. */
const HEADER = [
    ['Ключ', 'Менеджер', 'Наборов'],
    ['sheet:key', 'sheet:manager', 'call:all'],
];
/** Строки 3–7: два ключа подряд, пустая, «итого» (не ключ), ключ. */
const KEYS = [
    ['2026-12-18|7'],
    ['2026-12-19|7'],
    [],
    ['итого'],
    ['2026-12-20|7'],
];

const table = (day: string): KpiSheetTable => ({
    columns: [{ code: 'call:all', title: 'Наборов' }],
    rows: [
        {
            day,
            userId: 7,
            userName: 'Анна',
            cells: new Map([['call:all', 5]]),
        },
    ],
});

const cell = (day: string) => ({
    values: [{ userEnteredValue: { numberValue: googleSerialDay(day) } }],
});

describe('kpi-sheet-day-column.util', () => {
    it('«Дата» вернулась справа — даты из ключей у ВСЕХ строк с ключом, отрезками подряд идущих строк (updateCells)', () => {
        const snapshot = { header: HEADER, keys: KEYS };
        const plan = planKpiSheetWrite(snapshot, table('2026-12-19'));
        expect(plan.columnIndex.get('sheet:day')).toBe(3);
        expect(kpiSheetDayColumnRestored(snapshot, plan)).toBe(true);
        expect(kpiSheetDayColumnBackfill(SHEET_ID, snapshot, plan)).toEqual([
            {
                updateCells: {
                    start: { sheetId: SHEET_ID, rowIndex: 2, columnIndex: 3 },
                    rows: [cell('2026-12-18'), cell('2026-12-19')],
                    fields: 'userEnteredValue',
                },
            },
            {
                updateCells: {
                    start: { sheetId: SHEET_ID, rowIndex: 6, columnIndex: 3 },
                    rows: [cell('2026-12-20')],
                    fields: 'userEnteredValue',
                },
            },
        ]);
    });

    it('шапки нет (лист пуст) или «Дата» на месте — не возвращаем', () => {
        const empty = { header: [], keys: [] };
        const fresh = planKpiSheetWrite(empty, table('2026-12-19'));
        expect(kpiSheetDayColumnRestored(empty, fresh)).toBe(false);
        expect(kpiSheetDayColumnBackfill(SHEET_ID, empty, fresh)).toEqual([]);
        const full = {
            header: [
                ['Ключ', 'Дата', 'Менеджер'],
                ['sheet:key', 'sheet:day', 'sheet:manager'],
            ],
            keys: [['2026-12-18|7']],
        };
        const plan = planKpiSheetWrite(full, table('2026-12-19'));
        expect(kpiSheetDayColumnBackfill(SHEET_ID, full, plan)).toEqual([]);
    });
});
