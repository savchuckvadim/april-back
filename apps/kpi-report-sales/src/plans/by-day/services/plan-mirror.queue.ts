import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { QueueDispatcherService } from '@/modules/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_JOB_OPTIONS,
} from '../constants/plan-days.const';
import {
    PLAN_MIRROR_JOB_ID_PREFIX,
    PLAN_MIRROR_JOB_KIND,
    planMirrorMonthJobId,
    type PlanMirrorJob,
    type PlanMirrorJobKind,
} from '../constants/plan-mirror.const';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Постановка зеркала в очередь: запись в Битрикс идёт в воркере с
 * повторами (занятый замок портала, сбой Битрикса), а не в запросе
 * правки и не в тике крона. Сбой постановки правку не отменяет — warn.
 */
@Injectable()
export class PlanMirrorQueue {
    private readonly logger = new Logger(PlanMirrorQueue.name);

    constructor(private readonly dispatcher: QueueDispatcherService) {}

    /** Зеркало после правки или смены периода; true — поставлено. */
    async enqueue(
        domain: string,
        kind: PlanMirrorJobKind,
        userIds: readonly number[] | null,
        codes: readonly PlanIndicatorCode[],
    ): Promise<boolean> {
        return this.dispatch(
            {
                domain,
                kind,
                userIds: userIds ? [...userIds] : null,
                codes: [...codes],
            },
            `${PLAN_MIRROR_JOB_ID_PREFIX}:${kind}:${domain}:${randomUUID()}`,
        );
    }

    /** Зеркало ростера на смене месяца (один jobId на портал и месяц). */
    async enqueueMonth(
        domain: string,
        month: string,
        codes: readonly PlanIndicatorCode[],
    ): Promise<boolean> {
        return this.dispatch(
            {
                domain,
                kind: PLAN_MIRROR_JOB_KIND.month,
                userIds: null,
                codes: [...codes],
                month,
            },
            planMirrorMonthJobId(domain, month),
        );
    }

    private async dispatch(
        job: PlanMirrorJob,
        jobId: string,
    ): Promise<boolean> {
        try {
            await this.dispatcher.dispatch<PlanMirrorJob>(
                QueueNames.SALES_KPI_REPORT,
                JobNames.SALES_KPI_PLAN_MIRROR,
                job,
                jobId,
                PLAN_MIRROR_JOB_OPTIONS,
            );
            return true;
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${job.domain}: зеркало (${job.kind}) не поставлено в очередь — ${messageOf(error)}`,
            );
            return false;
        }
    }
}
