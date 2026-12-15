import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from 'src/modules/queue/constants/queue-names.enum';
import { JobNames } from 'src/modules/queue/constants/job-names.enum';
import { RedisService } from '@/core/redis/redis.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_MONTH_MARK_PREFIX,
    PLAN_MIRROR_MONTH_MARK_TTL_SECONDS,
} from '../constants/plan-days.const';
import {
    PLAN_MIRROR_JOB_KIND,
    type PlanMirrorJob,
} from '../constants/plan-mirror.const';
import { PlanDaysRepository } from '../services/plan-days.repository';
import { PlanMirrorService } from '../services/plan-mirror.service';
import { PlanStateRepository } from '../services/plan-state.repository';
import { PlansByDayReader } from '../services/plans-by-day.reader';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** Отметка «зеркало месяца записано» портала. */
export const planMirrorMonthMarkKey = (domain: string, month: string): string =>
    `${PLAN_MIRROR_MONTH_MARK_PREFIX}:${domain}:${month}`;

/**
 * Воркер зеркала планов в поля пользователя (очередь SALES_KPI_REPORT,
 * JobNames.SALES_KPI_PLAN_MIRROR). Настройку выключили, пока задача ждала, —
 * ничего не пишет. Смена месяца: после подтверждённой записи — отметка
 * месяца в Redis и месяц зеркала в состоянии портала (сбой предыдущей
 * записи этим снят). Ошибка — Bull повторяет (замок занят, сбой
 * Битрикса); на последней попытке — момент сбоя в состояние портала
 * (сверка полей тогда не идёт сама) и тревога.
 */
@Processor(QueueNames.SALES_KPI_REPORT)
export class PlanMirrorProcessor {
    private readonly logger = new Logger(PlanMirrorProcessor.name);

    constructor(
        private readonly mirrors: PlanMirrorService,
        private readonly settings: PlansByDayReader,
        private readonly repository: PlanDaysRepository,
        private readonly states: PlanStateRepository,
        private readonly redisService: RedisService,
    ) {}

    @Process(JobNames.SALES_KPI_PLAN_MIRROR)
    async handle(job: Job<PlanMirrorJob>): Promise<void> {
        const { domain, kind } = job.data;
        if (!(await this.settings.enabled(domain))) {
            this.logger.log(
                `${PLAN_DAYS_LOG_TAG} ${domain}: планы по дням выключены — зеркало (${kind}) не пишется`,
            );
            return;
        }
        try {
            const outcome = await this.mirrors.mirror(
                domain,
                job.data.userIds,
                job.data.codes,
            );
            if (kind !== PLAN_MIRROR_JOB_KIND.month) return;
            const portalId = await this.repository.requirePortalId(domain);
            await this.states.writeMirror(portalId, domain, {
                lastMirrorMonth: outcome.month,
                mirrorFailedAt: null,
            });
            await this.redisService
                .getClient()
                .set(
                    planMirrorMonthMarkKey(domain, outcome.month),
                    '1',
                    'EX',
                    PLAN_MIRROR_MONTH_MARK_TTL_SECONDS,
                );
        } catch (error) {
            await this.noteFailure(job, error);
            throw error;
        }
    }

    /** Последняя попытка — момент сбоя в состояние и тревога. */
    private async noteFailure(
        job: Job<PlanMirrorJob>,
        error: unknown,
    ): Promise<void> {
        const attempts = job.opts.attempts ?? 1;
        if (job.attemptsMade + 1 < attempts) return;
        const { domain, kind } = job.data;
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${domain}: зеркало планов (${kind}) не записано после ${attempts} попыток — ${messageOf(error)}`,
            { telegram: true, domain },
        );
        try {
            const portalId = await this.repository.requirePortalId(domain);
            await this.states.writeMirror(portalId, domain, {
                mirrorFailedAt: new Date().toISOString(),
            });
        } catch (stateError) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: сбой зеркала не записан в состояние — ${messageOf(stateError)}`,
            );
        }
    }
}
