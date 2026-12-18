import { Injectable } from '@nestjs/common';
import type { Job } from 'bull';
import { QueueDispatcherService } from '@/modules/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import {
    ReportRecountMarkService,
    type ReportRecountKey,
} from '../cache/report-recount-mark.service';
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

/** Опции задачи очереди: ретраи, пауза, удаление после конца. */
export type ReportJobOptions = typeof REPORT_JOB_OPTIONS;

/**
 * Задача отчёта, статистики звонков или дневного дайджеста (одна очередь
 * SALES_KPI_REPORT): что ставить и чей это результат.
 */
export interface ReportJobRequest<T> {
    name:
        | JobNames.SALES_KPI_REPORT_GENERATE
        | JobNames.SALES_CALLING_STATISTIC
        | JobNames.SALES_DIGEST_GENERATE;
    /** Пространство кэша результата (отметка пересчёта — по нему и ключу). */
    app: string;
    domain: string;
    resultKey: string;
    jobId: string;
    data: T;
    forceRefresh: boolean;
    /**
     * Защита «Пересчитать» (отметка, удаление ждущей, своя задача `:force`):
     * у отчёта — только в режиме хранилища `on`, у дайджеста — всегда.
     */
    recountGuard: boolean;
    /** Свои опции задачи; не заданы — REPORT_JOB_OPTIONS. */
    options?: ReportJobOptions;
}

/** Чем занят jobId: свободен (или освобождён), идёт обычная, идёт пересчёт. */
type JobSlot = 'free' | 'running' | 'recounting';

/** Задача в очереди — сама «Пересчитать». */
const isRecount = (job: Job): boolean => {
    const data: unknown = job.data;
    return (
        typeof data === 'object' &&
        data !== null &&
        (data as { forceRefresh?: unknown }).forceRefresh === true
    );
};

/**
 * Постановка задач отчёта и дневного дайджеста. Без защиты пересчёта
 * (`recountGuard`: отчёт не в режиме хранилища `on`) — как раньше: один
 * jobId, дубли схлопывает Bull. С защитой — «Пересчитать» не удваивает
 * расчёт:
 *  - обычная задача, пока идёт пересчёт по ключу (отметка), не ставится;
 *  - «Пересчитать»: ждущая задача с тем же jobId удаляется, пересчёт —
 *    тем же jobId; выполняется обычная — пересчёт своей задачей (`:force`)
 *    с отметкой «идёт пересчёт» (токен — id этой задачи) и меткой
 *    поколения; выполняется сам пересчёт — второй не ставится.
 * Без bitrix-состояния.
 */
@Injectable()
export class ReportJobScheduler {
    constructor(
        private readonly queue: QueueDispatcherService,
        private readonly recounts: ReportRecountMarkService,
    ) {}

    async schedule<T>(job: ReportJobRequest<T>): Promise<void> {
        if (!job.recountGuard) {
            await this.dispatch(job, job.jobId);
            return;
        }
        const at: ReportRecountKey = {
            app: job.app,
            domain: job.domain,
            resultKey: job.resultKey,
        };
        if (!job.forceRefresh) {
            if (await this.recounts.isMarked(at)) return;
            await this.dispatch(job, job.jobId);
            return;
        }
        const slot = await this.slotOf(job.jobId);
        if (slot === 'recounting') return;
        if (slot === 'free') {
            await this.dispatch(job, job.jobId);
            return;
        }
        // Обычная уже считается: пересчёт — своей задачей, обычная не
        // пишет кэш и не шлёт «готово» поверх (отметка и поколение).
        const forceId = job.jobId + REPORT_JOB_ID_FORCE_SUFFIX;
        await this.recounts.begin(at, forceId, new Date());
        try {
            await this.dispatch(job, forceId);
        } catch (error) {
            await this.recounts.release(at, forceId);
            throw error;
        }
    }

    /**
     * Чем занят jobId: задачи нет — свободен; ждёт (или ждёт повтора) —
     * удаляется и свободен; выполняется — обычная или пересчёт. Удаление не
     * удалось — смотрим ещё раз: задачи уже нет — свободен, взялась в
     * работу — выполняется, иначе ошибка как есть.
     */
    private async slotOf(jobId: string): Promise<JobSlot> {
        const existing = await this.queue.getJob(
            QueueNames.SALES_KPI_REPORT,
            jobId,
        );
        if (!existing) return 'free';
        const running = await this.runningSlot(existing);
        if (running) return running;
        try {
            await existing.remove();
            return 'free';
        } catch (error) {
            const again = await this.queue.getJob(
                QueueNames.SALES_KPI_REPORT,
                jobId,
            );
            if (!again) return 'free';
            const slot = await this.runningSlot(again);
            if (slot) return slot;
            throw error;
        }
    }

    private async runningSlot(job: Job): Promise<JobSlot | null> {
        if ((await job.getState()) !== 'active') return null;
        return isRecount(job) ? 'recounting' : 'running';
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
            job.options ?? REPORT_JOB_OPTIONS,
        );
    }
}
