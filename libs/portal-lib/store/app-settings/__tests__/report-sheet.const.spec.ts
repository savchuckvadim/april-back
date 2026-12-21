import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
} from '../portal-app-settings.schema';
import {
    isReportSheetActive,
    isReportSheetConfigured,
    parseSpreadsheetId,
    REPORT_SHEET_DEFAULTS,
    resolveReportSheetSettings,
} from '../lib/report-sheet.const';

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-xy';

describe('parseSpreadsheetId', () => {
    it.each([
        [`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, ID],
        [`https://docs.google.com/spreadsheets/d/${ID}`, ID],
        [`https://docs.google.com/spreadsheets/u/1/d/${ID}/edit?gid=5`, ID],
        [`  ${ID}  `, ID],
    ])('%s → ID', (raw, expected) => {
        expect(parseSpreadsheetId(raw)).toBe(expected);
    });

    it.each([
        [''],
        ['   '],
        ['таблица Дарьи'],
        ['abc'],
        ['https://example.com/'],
        ['https://docs.google.com/spreadsheets/d/e/2PACX-1vQ/pubhtml'],
        [42],
        [null],
        [undefined],
    ])('%p — не задано', raw => {
        expect(parseSpreadsheetId(raw)).toBeNull();
    });
});

describe('resolveReportSheetSettings', () => {
    it('пустые значения — значения по умолчанию, выключено', () => {
        const settings = resolveReportSheetSettings({
            enabled: undefined,
            spreadsheet: undefined,
            tabName: undefined,
            todayHourly: undefined,
            backfillDays: undefined,
        });
        expect(settings).toEqual({
            enabled: false,
            spreadsheetId: null,
            spreadsheetRaw: '',
            tabName: REPORT_SHEET_DEFAULTS.tabName,
            todayHourly: false,
            backfillDays: REPORT_SHEET_DEFAULTS.backfillDays,
        });
        expect(isReportSheetActive(settings)).toBe(false);
        expect(isReportSheetConfigured(settings)).toBe(false);
    });

    it('число дней — в пределах 1…31, дробь отбрасывается', () => {
        const days = (raw: unknown): number =>
            resolveReportSheetSettings({
                enabled: true,
                spreadsheet: ID,
                tabName: 'Лист',
                todayHourly: true,
                backfillDays: raw,
            }).backfillDays;
        expect(days(-5)).toBe(1);
        expect(days(0)).toBe(1);
        expect(days(7.9)).toBe(7);
        expect(days(1000)).toBe(31);
        expect(days('7')).toBe(REPORT_SHEET_DEFAULTS.backfillDays);
        expect(days(Number.NaN)).toBe(REPORT_SHEET_DEFAULTS.backfillDays);
    });

    it('имя листа: пробелы по краям убираются, пусто или длиннее 100 — по умолчанию', () => {
        const tab = (raw: unknown): string =>
            resolveReportSheetSettings({
                enabled: false,
                spreadsheet: '',
                tabName: raw,
                todayHourly: false,
                backfillDays: 3,
            }).tabName;
        expect(tab('  KPI April ')).toBe('KPI April');
        expect(tab('   ')).toBe(REPORT_SHEET_DEFAULTS.tabName);
        expect(tab('x'.repeat(101))).toBe(REPORT_SHEET_DEFAULTS.tabName);
    });

    it('включено и таблица задана — запись идёт; мусор в ссылке — портал в списке, но не пишется', () => {
        const active = resolveReportSheetSettings({
            enabled: true,
            spreadsheet: ID,
            tabName: '',
            todayHourly: false,
            backfillDays: 3,
        });
        expect(isReportSheetActive(active)).toBe(true);
        const broken = resolveReportSheetSettings({
            enabled: false,
            spreadsheet: 'не ссылка',
            tabName: '',
            todayHourly: false,
            backfillDays: 3,
        });
        expect(broken.spreadsheetId).toBeNull();
        expect(isReportSheetActive(broken)).toBe(false);
        expect(isReportSheetConfigured(broken)).toBe(true);
    });

    it('булевы — только true: строка «true» не включает', () => {
        const settings = resolveReportSheetSettings({
            enabled: 'true',
            spreadsheet: ID,
            tabName: '',
            todayHourly: 1,
            backfillDays: 3,
        });
        expect(settings.enabled).toBe(false);
        expect(settings.todayHourly).toBe(false);
    });

    it('схема kpi-sales: значения по умолчанию совпадают с константами', () => {
        const schema = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales];
        expect(schema.reportSheetEnabled.default).toBe(
            REPORT_SHEET_DEFAULTS.enabled,
        );
        expect(schema.reportSheetSpreadsheet.default).toBe('');
        expect(schema.reportSheetTab.default).toBe(
            REPORT_SHEET_DEFAULTS.tabName,
        );
        expect(schema.reportSheetTodayHourly.default).toBe(false);
        expect(schema.reportSheetBackfillDays.default).toBe(3);
        expect(schema.reportSheetSpreadsheet.description).toContain(
            'все, у кого есть ссылка',
        );
    });
});
