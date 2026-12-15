import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import { RedisService } from '@/core/redis/redis.service';
import { PLAN_INDICATOR_CODE_LIST } from '../../constants/plan-indicators.const';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_CRON_NAME,
    PLAN_MIRROR_REFRESH_CRON,
} from '../constants/plan-days.const';
import { planMirrorMonthMarkKey } from '../queue/plan-mirror.processor';
import { PlanMirrorQueue } from '../services/plan-mirror.queue';
import { PlanMirrorService } from '../services/plan-mirror.service';
import { PlansByDayReader } from '../services/plans-by-day.reader';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Зеркало планов в поля пользователя на смене месяца: правки пишут поле
 * сразу, но в новом месяце месячный план по нормам другой (число рабочих
 * дней у дневной и недельной норм, версии норм), а правок может не быть.
 * Раз в сутки (один запуск на кластер) порталам с включёнными планами по
 * дням, у которых зеркало текущего месяца ещё не записано (нет отметки),
 * ставится задача ростера по всем показателям — jobId по порталу и месяцу,
 * повторный тик дубля не даёт. Тик только ставит задачи; запись и отметка
 * месяца (после подтверждённой записи) — в воркере. Ошибка портала не
 * прерывает обход.
 */
@Injectable()
export class PlanMirrorScheduler {
    private readonly logger = new Logger(PlanMirrorScheduler.name);

    constructor(
        private readonly settings: PlansByDayReader,
        private readonly mirrors: PlanMirrorService,
        private readonly queue: PlanMirrorQueue,
        private readonly redisService: RedisService,
    ) {}

    @CronOncePerCluster(PLAN_MIRROR_CRON_NAME)
    @Cron(PLAN_MIRROR_REFRESH_CRON, { name: PLAN_MIRROR_CRON_NAME })
    async tick(): Promise<void> {
        await this.dispatchAll();
    }

    /** Порталы, которым поставлена задача зеркала месяца. */
    async dispatchAll(now: Date = new Date()): Promise<string[]> {
        let domains: string[] = [];
        try {
            domains = await this.settings.enabledDomains();
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} зеркало месяца: порталы не прочитаны — ${messageOf(error)}`,
            );
            return [];
        }
        const queued: string[] = [];
        for (const domain of domains) {
            if (await this.dispatchDomain(domain, now)) queued.push(domain);
        }
        return queued;
    }

    private async dispatchDomain(domain: string, now: Date): Promise<boolean> {
        const month = this.mirrors.currentMonth(domain, now).from.slice(0, 7);
        try {
            const marked = await this.redisService
                .getClient()
                .exists(planMirrorMonthMarkKey(domain, month));
            if (marked === 1) return false;
            return await this.queue.enqueueMonth(
                domain,
                month,
                PLAN_INDICATOR_CODE_LIST,
            );
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: зеркало месяца не поставлено — ${messageOf(error)}`,
            );
            return false;
        }
    }
}
