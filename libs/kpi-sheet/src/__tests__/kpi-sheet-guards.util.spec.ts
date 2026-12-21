import {
    KPI_SHEET_ERROR,
    KPI_SHEET_LAYOUT_TEXT,
    KpiSheetError,
} from '../constants/kpi-sheet-messages.const';
import { googleSerialDay } from '../lib/kpi-sheet-cells.util';
import {
    assertKpiSheetLayout,
    assertKpiSheetRowsAttached,
    kpiSheetDateColumn,
    kpiSheetHasHeader,
    kpiSheetHasKeyCode,
    kpiSheetKeyDay,
    kpiSheetLooksEmpty,
} from '../lib/kpi-sheet-guards.util';

const CODES = ['sheet:key', 'sheet:day', 'sheet:manager', 'call:all'];
const HEADER = [['Ключ', 'Дата', 'Менеджер', 'Звонки'], CODES];

const thrown = (run: () => void): KpiSheetError => {
    try {
        run();
    } catch (error) {
        return error as KpiSheetError;
    }
    throw new Error('ошибки не было');
};

describe('kpi-sheet-guards.util', () => {
    it('шапка, пустота, код ключа в A2', () => {
        expect(kpiSheetHasHeader([[], ['  ']])).toBe(false);
        expect(kpiSheetHasHeader([[], ['', 'x']])).toBe(true);
        expect(kpiSheetLooksEmpty([], [[''], []])).toBe(true);
        expect(kpiSheetLooksEmpty([], [['2026-12-20|7']])).toBe(false);
        expect(kpiSheetHasKeyCode(HEADER)).toBe(true);
        expect(kpiSheetHasKeyCode([['Менеджер'], []])).toBe(false);
    });

    it('колонка «Дата» — по коду; шапки нет — её место в нашей раскладке (B)', () => {
        expect(kpiSheetDateColumn(HEADER)).toBe(1);
        expect(
            kpiSheetDateColumn([[], ['sheet:key', 'x', 'y', 'sheet:day']]),
        ).toBe(3);
        expect(kpiSheetDateColumn([])).toBe(1);
        expect(kpiSheetDateColumn([[], ['  ']])).toBe(1);
    });

    it('шапка есть, а «Дата» удалили — null (не B: там теперь «Менеджер»)', () => {
        expect(
            kpiSheetDateColumn([
                ['Ключ', 'Менеджер'],
                ['sheet:key', 'sheet:manager', 'call:all'],
            ]),
        ).toBeNull();
    });

    it('день из ключа строки; не наш ключ — null', () => {
        expect(kpiSheetKeyDay('2026-12-20|7')).toBe('2026-12-20');
        expect(kpiSheetKeyDay(' 2026-12-20|7 ')).toBe('2026-12-20');
        expect(kpiSheetKeyDay('итого')).toBeNull();
        expect(kpiSheetKeyDay(undefined)).toBeNull();
    });

    it('раскладка: шапки нет или A2 — код ключа — можно; иначе «сдвинута»', () => {
        expect(() => assertKpiSheetLayout([])).not.toThrow();
        expect(() => assertKpiSheetLayout(HEADER)).not.toThrow();
        const error = thrown(() =>
            assertKpiSheetLayout([['Дата'], ['sheet:day']]),
        );
        expect(error.code).toBe(KPI_SHEET_ERROR.layoutBroken);
        expect(error.adminText).toBe(KPI_SHEET_LAYOUT_TEXT.shifted);
    });

    it('строки при ключах: «Дата» = день ключа; пустые строки и имя менеджера не мешают', () => {
        expect(() =>
            assertKpiSheetRowsAttached(
                [['2026-12-20|7', 0, 'Другое имя'], [], ['2026-12-21|8']],
                [
                    googleSerialDay('2026-12-20'),
                    undefined,
                    googleSerialDay('2026-12-21'),
                ],
            ),
        ).not.toThrow();
    });

    it('«Дата» не совпала, пропала или ключ не нашей формы — стоп с текстом п. 21 и счётом строк', () => {
        const error = thrown(() =>
            assertKpiSheetRowsAttached(
                [
                    ['2026-12-20|7'],
                    ['2026-12-21|8'],
                    ['мусор'],
                    ['2026-12-22|9'],
                ],
                [
                    googleSerialDay('2026-12-20'),
                    googleSerialDay('2026-12-20'),
                    googleSerialDay('2026-12-20'),
                    undefined,
                ],
            ),
        );
        expect(error).toBeInstanceOf(KpiSheetError);
        expect(error.code).toBe(KPI_SHEET_ERROR.layoutBroken);
        expect(error.adminText).toBe(KPI_SHEET_LAYOUT_TEXT.detachedRows);
        expect(error.message).toBe(
            'Строк, у которых «Дата» не совпадает с днём ключа: 3 (первая — строка 4)',
        );
    });
});
