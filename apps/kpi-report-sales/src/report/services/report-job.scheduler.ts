import { Injectable } from '@nestjs/common';
import { QueueDispatcherService } from '@/modules/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { ReportRecountMarkService } from '../cache/report-recount-mark.service';
import {
    KPI_JOB_ATTEMPTS,
    KPI_JOB_BACKOFF_DELAY_MS,
    REPORT_JOB_ID_FORCE_SUFFIX,
} from '../constants/report-queue.const';

/** Опции задач отчёта: ретраи с паузой, задача удаляется сразу после конца. */
export const REPORT_JOB_OPTIONS = {
    attempts: KPI_JOB_ATTEMPTS,
    backoff: { type: 'fixed' as const, delay: KPI_JOB_BACKOFF_DELAY_MS },
    removeOnComplete: true,
    removeOnFail: true,
};

/** Задача отчёта или статистики звонков: что ставить и чей это результат. */
export interface ReportJobRequest<T> {
    name: JobNames.SALES_KPI_REPORT_GENERATE | JobNames.SALES_CALLING_STATISTIC;
    /** Пространство кэша результата (отметка пересчёта — по нему и ключу). */
    app: string;
    domain: string;
    resultKey: string;
    jobId: string;
    data: T;
    forceRefresh: boolean;
}

/**
 * Постановка задач отчёта так, чтобы «Пересчитать» не удваивало расчёт:
 *  - обычная задача — по jobId (дубли схлопывает Bull); идёт пересчёт по
 *    этому ключу (отметка) — не ставится, его результат и будет итоговым;
 *  - «Пересчитать»: ждущая задача с тем же jobId удаляется, пересчёт
 *    ставится тем же jobId; выполняющаяся — пересчёт своей задачей
 *    (`:force`) и отметка «идёт пересчёт» на ключ результата.
 * Без bitrix-состояния.
 */
@Injectable()
export class ReportJobScheduler {
    constructor(
        private readonly queue: QueueDispatcherService,
        private readonly recounts: ReportRecountMarkService,
    ) {}

    async schedule<T>(job: ReportJobRequest<T>): Promise<void> {
        if (!job.forceRefresh) {
            if (
                await this.recounts.isMarked(job.app, job.domain, job.resultKey)
            ) {
                return;
            }
            await this.dispatch(job, job.jobId);
            return;
        }
        if (await this.freeJobId(job.jobId)) {
            await this.dispatch(job, job.jobId);
            return;
        }
        // Обычная уже считается: пересчёт — своей задачей, обычная не
        // пишет кэш и не шлёт «готово» поверх (отметка).
        await this.recounts.mark(job.app, job.domain, job.resultKey);
        await this.dispatch(job, job.jobId + REPORT_JOB_ID_FORCE_SUFFIX);
    }

    /**
     * Освободить jobId под пересчёт: задачи нет — свободен; ждёт (или ждёт
     * повтора) — удаляется; выполняется (или взялась в работу между
     * проверкой и удалением) — нет.
     */
    private async freeJobId(jobId: string): Promise<boolean> {
        const existing = await this.queue.getJob(
            QueueNames.SALES_KPI_REPORT,
            jobId,
        );
        if (!existing) return true;
        if ((await existing.getState()) === 'active') return false;
        try {
            await existing.remove();
            return true;
        } catch {
            return false;
        }
    }

    private async dispatch<T>(
        job: ReportJobRequest<T>,
        jobId: string,
    ): Promise<void> {
        await this.queue.dispatch(
            QueueNames.SALES_KPI_REPORT,
            job.name,
            job.data,
            jobId,
            REPORT_JOB_OPTIONS,
        );
    }
}
