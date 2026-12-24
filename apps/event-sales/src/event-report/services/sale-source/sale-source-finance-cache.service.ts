import { Injectable, Logger } from '@nestjs/common';
import { AppCacheService } from '@lib/app-cache';
import {
    SALES_FINANCE_CACHE_PREFIX,
    salesFinanceClosedMonthKey,
    salesFinanceClosedResultKeyPrefix,
} from '@lib/shared/lib/deal-finance/sales-finance-cache.const';

/**
 * Сброс кэша «Финансы → Продажи» после смены источника продажи сделки:
 * закрытый месяц живёт в кэше сутки–30 дней, без сброса правка не видна.
 * Сбрасываются месяц закрытия сделки и итоги закрытых продаж домена (они
 * живут минуты). Адрес кэша — из lib, общий с kpi-report-sales. Сбой — в
 * журнал: правка в Битриксе уже записана, кэш протухнет сам.
 */
@Injectable()
export class SaleSourceFinanceCacheService {
    private readonly logger = new Logger(SaleSourceFinanceCacheService.name);

    constructor(private readonly appCache: AppCacheService) {}

    async resetMonth(domain: string, month: string | null): Promise<void> {
        const prefixes = [
            ...(month ? [salesFinanceClosedMonthKey(month)] : []),
            salesFinanceClosedResultKeyPrefix(),
        ];
        for (const keyPrefix of prefixes) {
            try {
                await this.appCache.reset({
                    app: SALES_FINANCE_CACHE_PREFIX,
                    domain,
                    keyPrefix,
                });
            } catch (error) {
                this.logger.warn(
                    `[${domain}] кэш финансов ${keyPrefix} не сброшен: ` +
                        `${(error as Error).message}`,
                );
            }
        }
    }
}
