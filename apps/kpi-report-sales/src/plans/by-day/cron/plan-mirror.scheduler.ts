import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_CRON_NAME,
    PLAN_MIRROR_NIGHTLY_CRON,
} from '../constants/plan-days.const';
import { PLAN_MIRROR_JOB_KIND } from '../constants/plan-mirror.const';
import { PlanMirrorQueue } from '../services/plan-mirror.queue';
import { PlansByDayReader } from '../services/plans-by-day.reader';
import { KPI_WORK } from '../../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../../shared/lib/kpi-call-source.decorator';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Ночное зеркало планов в поля пользователя: каждую ночь (один запуск на
 * кластер) каждому порталу с включёнными планами по дням ставится задача
 * зеркала — ростер × все показатели, только отличия. Так поле само
 * догоняет новый месяц, квартал или год и чинит запись, упавшую днём. Тик
 * только ставит задачи; запись — в воркере. Ошибка портала не прерывает
 * обход.
 */
@Injectable()
export class PlanMirrorScheduler {
    private readonly logger = new Logger(PlanMirrorScheduler.name);

    constructor(
        private readonly settings: PlansByDayReader,
        private readonly queue: PlanMirrorQueue,
    ) {}

    @CronOncePerCluster(PLAN_MIRROR_CRON_NAME)
    @Cron(PLAN_MIRROR_NIGHTLY_CRON, { name: PLAN_MIRROR_CRON_NAME })
    @KpiCallSource(KPI_WORK.planMirrorNightly)
    async tick(): Promise<void> {
        await this.dispatchAll();
    }

    /** Порталы, которым поставлена задача зеркала. */
    async dispatchAll(): Promise<string[]> {
        let domains: string[] = [];
        try {
            domains = await this.settings.enabledDomains();
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ночное зеркало: порталы не прочитаны — ${messageOf(error)}`,
            );
            return [];
        }
        const queued: string[] = [];
        for (const domain of domains) {
            if (
                await this.queue.enqueue(domain, PLAN_MIRROR_JOB_KIND.nightly)
            ) {
                queued.push(domain);
            }
        }
        return queued;
    }
}
