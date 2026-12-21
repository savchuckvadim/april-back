import { googleSerialDay } from '../lib/kpi-sheet-cells.util';
import {
    kpiSheetDayColumnBackfill,
    kpiSheetDayColumnRestored,
} from '../lib/kpi-sheet-day-column.util';
import { planKpiSheetWrite } from '../lib/kpi-sheet-layout.util';
import type { KpiSheetTable } from '../types/kpi-sheet-table.type';

const TAB = 'April: данные';
/** Шапка без «Дата»: клиент удалил колонку B. */
const HEADER = [
    ['Ключ', 'Менеджер', 'Наборов'],
    ['sheet:key', 'sheet:manager', 'call:all'],
];
const KEYS = [['2026-12-18|7'], [], ['2026-12-19|7'], ['итого']];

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

describe('kpi-sheet-day-column.util', () => {
    it('«Дата» вернулась справа — даты из ключей у строк вне записи, остальные null', () => {
        const snapshot = { header: HEADER, keys: KEYS };
        const plan = planKpiSheetWrite(snapshot, table('2026-12-19'));
        expect(plan.columnIndex.get('sheet:day')).toBe(3);
        expect(kpiSheetDayColumnRestored(snapshot, plan)).toBe(true);
        expect(kpiSheetDayColumnBackfill(TAB, snapshot, plan)).toEqual({
            range: "'April: данные'!D3:D6",
            values: [[googleSerialDay('2026-12-18')], [null], [null], [null]],
        });
    });

    it('шапки нет (лист пуст) или «Дата» на месте — не возвращаем', () => {
        const empty = { header: [], keys: [] };
        const fresh = planKpiSheetWrite(empty, table('2026-12-19'));
        expect(kpiSheetDayColumnRestored(empty, fresh)).toBe(false);
        expect(kpiSheetDayColumnBackfill(TAB, empty, fresh)).toBeNull();
        const full = {
            header: [
                ['Ключ', 'Дата', 'Менеджер'],
                ['sheet:key', 'sheet:day', 'sheet:manager'],
            ],
            keys: [['2026-12-18|7']],
        };
        const plan = planKpiSheetWrite(full, table('2026-12-19'));
        expect(kpiSheetDayColumnBackfill(TAB, full, plan)).toBeNull();
    });

    it('все строки с ключом и так перезаписываются — диапазона нет', () => {
        const snapshot = { header: HEADER, keys: [['2026-12-19|7']] };
        const plan = planKpiSheetWrite(snapshot, table('2026-12-19'));
        expect(kpiSheetDayColumnBackfill(TAB, snapshot, plan)).toBeNull();
    });
});
