import { Injectable, Logger } from '@nestjs/common';
import { QueueDispatcherService } from '@/modules/queue';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import {
    KPI_SHEET_BUSY_RETRY,
    KPI_SHEET_ERROR,
    KPI_SHEET_JOB_NAME,
    KPI_SHEET_JOB_OPTIONS,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_QUEUE,
    kpiSheetErrorText,
    kpiSheetRetryJobId,
    kpiSheetWriteJobId,
    type KpiSheetOwnErrorCode,
    type KpiSheetWriteJob,
} from '@lib/kpi-sheet';
import { KpiSheetDayStateRecorder } from './kpi-sheet-day-state.recorder';

/**
 * Запись сейчас нельзя (портал или лист пишет другая джоба, хранилище
 * держит перечитка, дочитка не удалась) — задача не теряется (ревью 21.12,
 * schedule#2, rows#3, numbers#0): та же джоба ставится заново через 5
 * минут, не больше 3 раз; после — ошибка у дней (код `code`: «портал
 * занят» или «дочитка не удалась»; прежние числа и момент записи остаются)
 * и тревога.
 */
@Injectable()
export class KpiSheetDeferral {
    private readonly logger = new Logger(KpiSheetDeferral.name);

    constructor(
        private readonly dispatcher: QueueDispatcherService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly states: KpiSheetDayStateRecorder,
    ) {}

    /** Отложить джобу; повторы кончились — ошибка дней и тревога. */
    async defer(
        job: KpiSheetWriteJob,
        days: readonly string[],
        reason: string,
        now: Date,
        code: KpiSheetOwnErrorCode = KPI_SHEET_ERROR.portalBusy,
    ): Promise<void> {
        const retry = (job.retry ?? 0) + 1;
        const baseJobId = kpiSheetWriteJobId(job);
        if (retry <= KPI_SHEET_BUSY_RETRY.attempts) {
            const jobId = kpiSheetRetryJobId(baseJobId, retry);
            await this.dispatcher.dispatch<KpiSheetWriteJob>(
                KPI_SHEET_QUEUE,
                KPI_SHEET_JOB_NAME,
                { ...job, retry },
                jobId,
                {
                    ...KPI_SHEET_JOB_OPTIONS,
                    delay: KPI_SHEET_BUSY_RETRY.delayMs,
                },
            );
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} ${job.domain}: ${reason} — запись отложена на ${KPI_SHEET_BUSY_RETRY.delayMs / 60_000} мин (повтор ${retry} из ${KPI_SHEET_BUSY_RETRY.attempts}) → ${jobId}`,
            );
            return;
        }
        const portalId = await this.portals.requirePortalId(job.domain);
        const { attempts, delayMs } = KPI_SHEET_BUSY_RETRY;
        const text = `${kpiSheetErrorText(code, null)} Запись повторялась ${attempts} раза через ${delayMs / 60_000} мин и не прошла (${reason}) — запишите дни ещё раз кнопкой «Записать сейчас».`;
        for (const day of days) {
            await this.states.failed(portalId, day, text, now);
        }
        this.logger.error(
            `${KPI_SHEET_LOG_TAG} ${job.domain}: ${reason} — запись не сделана после ${KPI_SHEET_BUSY_RETRY.attempts} повторов (${baseJobId})`,
            { telegram: true, domain: job.domain },
        );
    }
}
