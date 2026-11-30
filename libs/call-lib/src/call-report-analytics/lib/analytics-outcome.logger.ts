import type { Logger } from '@nestjs/common';
import type { CallReportAnalyticsQueryDto } from '../dto/call-report-analytics-query.dto';
import type { AnalyticsFilterResult } from './analytics-query-filter';

/**
 * Итог выборки отчёта в лог: сколько звонков, сколько прошло фильтры и
 * почему отчёт пуст. Вынесено из сервиса выборки, чтобы тот не рос.
 */
export function logAnalyticsOutcome(
    logger: Logger,
    label: string,
    query: CallReportAnalyticsQueryDto,
    totalCalls: number,
    result: AnalyticsFilterResult<unknown>,
    started: number,
): void {
    logger.log(
        `${label} (${query.domain}, ${query.from}..${query.to}): ` +
            `всего ${totalCalls}, после фильтров ${result.rows.length}, ` +
            `без менеджера отброшено ${result.skippedNoManager}, ` +
            `${Date.now() - started}мс`,
    );
    if (totalCalls === 0) {
        // Диагностика пустого отчёта: чаще всего это не баг, а отсутствие
        // обработанных звонков домена в БД этого окружения.
        logger.warn(
            `Период пуст: нет done-строк автоконвейера для ${query.domain}. ` +
                `Проверьте, что конвейер работал в этом окружении ` +
                `(POST /call-report/analyze или cron-скан) и период верный.`,
        );
    } else if (result.rows.length === 0) {
        logger.warn(
            `Все ${totalCalls} звонков отсеяны фильтрами ` +
                `(managerId=${query.managerId ?? '—'}, ` +
                `managerIds=${query.managerIds?.join(',') ?? '—'}, ` +
                `callType=${query.callType ?? '—'}, ` +
                `duration=${query.minDurationSec ?? 0}..${query.maxDurationSec ?? '∞'}). ` +
                `Попробуйте без фильтров, чтобы увидеть распределение.`,
        );
    }
}
