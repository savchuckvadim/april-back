import {
    REPORT_DAY_STORE_TOP_UP_INTERVAL,
    resolveReportDayStoreTopUpIntervalMin,
} from '../lib/report-day-store.const';

describe('resolveReportDayStoreTopUpIntervalMin', () => {
    it('пусто и мусор — 10 минут по умолчанию', () => {
        expect(REPORT_DAY_STORE_TOP_UP_INTERVAL.default).toBe(10);
        for (const value of [undefined, null, '', 'abc', NaN]) {
            expect(resolveReportDayStoreTopUpIntervalMin(value)).toBe(10);
        }
    });

    it('0 и отрицательное — выключено', () => {
        expect(resolveReportDayStoreTopUpIntervalMin(0)).toBe(0);
        expect(resolveReportDayStoreTopUpIntervalMin('0')).toBe(0);
        expect(resolveReportDayStoreTopUpIntervalMin(-5)).toBe(0);
    });

    it('в пределах 5–60: ниже — 5, выше — 60, строка с числом читается', () => {
        expect(resolveReportDayStoreTopUpIntervalMin(1)).toBe(5);
        expect(resolveReportDayStoreTopUpIntervalMin(15)).toBe(15);
        expect(resolveReportDayStoreTopUpIntervalMin('30')).toBe(30);
        expect(resolveReportDayStoreTopUpIntervalMin(500)).toBe(60);
    });
});
