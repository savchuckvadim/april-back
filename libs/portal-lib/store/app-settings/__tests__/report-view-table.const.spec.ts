import {
    EnumPortalAppCode,
    getPortalAppDefaults,
} from '../portal-app-settings.schema';
import {
    isReportViewTableHeader,
    REPORT_VIEW_QUICK_PERIODS_DEFAULT,
    REPORT_VIEW_TABLE_DEFAULTS,
    REPORT_VIEW_TABLE_HEADER_OPTIONS,
    REPORT_VIEW_TABLE_HEADERS,
    resolveReportViewTableHeader,
} from '../lib/report-view-table.const';

/*
 * Вид таблиц отчёта по умолчанию для портала: по умолчанию — как до 15.12
 * (групп нет, полные названия); непонятное значение настройки — тоже
 * полные названия, а не пустая шапка.
 */
describe('вид таблиц отчёта по умолчанию', () => {
    it('по умолчанию: групп нет, полные названия — и в схеме kpi-sales', () => {
        expect(REPORT_VIEW_TABLE_DEFAULTS).toEqual({
            groups: false,
            header: 'full',
        });
        const defaults = getPortalAppDefaults(EnumPortalAppCode.kpiSales);
        expect(defaults.reportViewTableGroups).toBe(false);
        expect(defaults.reportViewTableHeader).toBe('full');
    });

    it('варианты админки — ровно три вида шапки, по-русски', () => {
        expect(REPORT_VIEW_TABLE_HEADER_OPTIONS.map(item => item.code)).toEqual(
            [...REPORT_VIEW_TABLE_HEADERS],
        );
        for (const option of REPORT_VIEW_TABLE_HEADER_OPTIONS) {
            expect(option.name).toMatch(/[А-Яа-я]/);
        }
    });

    it('чужое, пустое и не строка — полные названия', () => {
        expect(isReportViewTableHeader('icons')).toBe(true);
        expect(isReportViewTableHeader('tiny')).toBe(false);
        expect(resolveReportViewTableHeader('short')).toBe('short');
        expect(resolveReportViewTableHeader('')).toBe('full');
        expect(resolveReportViewTableHeader(null)).toBe('full');
        expect(resolveReportViewTableHeader(1)).toBe('full');
    });

    it('быстрые периоды: по умолчанию выключены — и в схеме kpi-sales', () => {
        expect(REPORT_VIEW_QUICK_PERIODS_DEFAULT).toBe(false);
        const defaults = getPortalAppDefaults(EnumPortalAppCode.kpiSales);
        expect(defaults.reportViewQuickPeriods).toBe(false);
    });
});
