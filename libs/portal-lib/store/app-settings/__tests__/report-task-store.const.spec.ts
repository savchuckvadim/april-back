import {
    isReportTaskStoreEnabled,
    REPORT_TASK_STORE_MODE_OPTIONS,
    REPORT_TASK_STORE_MODES,
    REPORT_TASK_STORE_REFRESH_INTERVAL,
    resolveReportTaskStoreMode,
    resolveReportTaskStoreRefreshIntervalMin,
} from '../lib/report-task-store.const';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
} from '../portal-app-settings.schema';

describe('resolveReportTaskStoreMode', () => {
    it('off, shadow и on читаются как есть', () => {
        expect(REPORT_TASK_STORE_MODES).toEqual(['off', 'shadow', 'on']);
        for (const mode of REPORT_TASK_STORE_MODES) {
            expect(resolveReportTaskStoreMode(mode)).toBe(mode);
        }
    });

    it('пусто и мусор — выключено', () => {
        for (const value of [undefined, null, '', 'ON', 'вкл', 1, true, {}]) {
            expect(resolveReportTaskStoreMode(value)).toBe('off');
        }
    });

    it('загрузка идёт при shadow и on, при off — нет', () => {
        expect(isReportTaskStoreEnabled('off')).toBe(false);
        expect(isReportTaskStoreEnabled('shadow')).toBe(true);
        expect(isReportTaskStoreEnabled('on')).toBe(true);
    });

    it('у каждого режима — вариант для админки с русским названием', () => {
        expect(
            REPORT_TASK_STORE_MODE_OPTIONS.map(option => option.code),
        ).toEqual([...REPORT_TASK_STORE_MODES]);
        for (const option of REPORT_TASK_STORE_MODE_OPTIONS) {
            expect(option.name).toMatch(/[А-Яа-яЁё]/);
        }
    });
});

describe('resolveReportTaskStoreRefreshIntervalMin', () => {
    it('пусто и мусор — 15 минут по умолчанию', () => {
        expect(REPORT_TASK_STORE_REFRESH_INTERVAL.default).toBe(15);
        for (const value of [undefined, null, '', 'abc', NaN, Infinity, {}]) {
            expect(resolveReportTaskStoreRefreshIntervalMin(value)).toBe(15);
        }
    });

    it('ноль и отрицательное — тоже 15: выключает режим, а не интервал', () => {
        expect(resolveReportTaskStoreRefreshIntervalMin(0)).toBe(15);
        expect(resolveReportTaskStoreRefreshIntervalMin('0')).toBe(15);
        expect(resolveReportTaskStoreRefreshIntervalMin(-30)).toBe(15);
    });

    it('в пределах 5–1440: 30 и 60 как есть, ниже — 5, выше — 1440, дробное округляется', () => {
        expect(resolveReportTaskStoreRefreshIntervalMin(30)).toBe(30);
        expect(resolveReportTaskStoreRefreshIntervalMin('60')).toBe(60);
        expect(resolveReportTaskStoreRefreshIntervalMin(1)).toBe(5);
        expect(resolveReportTaskStoreRefreshIntervalMin(5)).toBe(5);
        expect(resolveReportTaskStoreRefreshIntervalMin(1440)).toBe(1440);
        expect(resolveReportTaskStoreRefreshIntervalMin(10_000)).toBe(1440);
        expect(resolveReportTaskStoreRefreshIntervalMin(29.6)).toBe(30);
    });
});

describe('настройки задач в базе в реестре kpi-sales', () => {
    const schema = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales];

    it('по умолчанию выключено и раз в 15 минут; описания по-русски без кодов', () => {
        expect(schema.reportTaskStoreMode.default).toBe('off');
        expect(schema.reportTaskStoreMode.options).toBe(
            REPORT_TASK_STORE_MODE_OPTIONS,
        );
        expect(schema.reportTaskStoreRefreshIntervalMin.default).toBe(15);
        for (const descriptor of [
            schema.reportTaskStoreMode,
            schema.reportTaskStoreRefreshIntervalMin,
        ]) {
            expect(descriptor.name).toMatch(/[А-Яа-яЁё]/);
            expect(descriptor.description).toMatch(/[А-Яа-яЁё]/);
            expect(`${descriptor.name} ${descriptor.description}`).not.toMatch(
                /[a-z]+_[a-z_]+/,
            );
        }
    });
});
