import type { Logger } from '@nestjs/common';
import type {
    DayStoreCheckDispatcher,
    DayStoreReportForCheck,
} from '../../day-store/services/day-store-check-dispatcher.service';

/** Постановка сверки отчёта с хранилищем; сбой — только в журнал. */
export async function enqueueDayStoreCheck(
    checks: Pick<DayStoreCheckDispatcher, 'enqueueFromReport'>,
    logger: Pick<Logger, 'warn'>,
    report: DayStoreReportForCheck,
): Promise<void> {
    try {
        await checks.enqueueFromReport(report);
    } catch (error) {
        logger.warn(
            `[${report.domain}] сверка с хранилищем не поставлена: ${(error as Error).message}`,
        );
    }
}
