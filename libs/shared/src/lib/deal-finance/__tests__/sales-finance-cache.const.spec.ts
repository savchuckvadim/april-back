import {
    SALES_FINANCE_CACHE_PREFIX,
    salesFinanceClosedMonthKey,
    salesFinanceClosedResultKeyPrefix,
} from '../sales-finance-cache.const';

/**
 * Адрес кэша «Финансы → Продажи» — один на два приложения: kpi-report-sales
 * пишет месяц, event-sales сбрасывает его при правке источника продажи.
 */
describe('адрес кэша финансов', () => {
    it('версия v9: в сделках появился код источника продажи', () => {
        expect(SALES_FINANCE_CACHE_PREFIX).toBe('sales-finance:v9');
    });

    it('ключ закрытого месяца внутри app AppCache', () => {
        expect(salesFinanceClosedMonthKey('2026-11')).toBe(
            'closed:month:2026-11',
        );
    });

    it('префикс итогов закрытых продаж', () => {
        expect(salesFinanceClosedResultKeyPrefix()).toBe('closed:result:');
    });
});
