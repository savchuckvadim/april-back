import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { RedisService } from '@/core/redis/redis.service';
import { PLAN_INDICATOR_CODE_LIST } from '../../constants/plan-indicators.const';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_MONTH_MARK_TTL_SECONDS,
    PLAN_MIRROR_REFRESH_CRON,
} from '../constants/plan-days.const';
import { PlanMirrorService } from '../services/plan-mirror.service';
import { PlansByDayReader } from '../services/plans-by-day.reader';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Зеркало планов в поля пользователя на смене месяца: правки пишут поле
 * сразу, но в новом месяце «действующий месячный план» другой (другое
 * число рабочих дней у дневной и недельной норм, другие версии норм), а
 * правок может не быть. Раз в сутки для порталов с включёнными планами по
 * дням: если в текущем месяце портала зеркало ростера ещё не писалось —
 * записать (все показатели каталога). Отметка месяца в Redis ставится
 * `SET NX` до записи — второй экземпляр приложения тот же месяц не пишет;
 * зеркало никого не записало — отметка снимается, повтор на следующие
 * сутки. Ошибка портала не прерывает обход.
 */
@Injectable()
export class PlanMirrorScheduler {
    private readonly logger = new Logger(PlanMirrorScheduler.name);

    constructor(
        private readonly settings: PlansByDayReader,
        private readonly mirrors: PlanMirrorService,
        private readonly redisService: RedisService,
    ) {}

    @Cron(PLAN_MIRROR_REFRESH_CRON)
    async tick(): Promise<void> {
        await this.refreshAll();
    }

    /** Порталы, которым записано зеркало месяца. */
    async refreshAll(now: Date = new Date()): Promise<string[]> {
        const done: string[] = [];
        let domains: string[] = [];
        try {
            domains = await this.settings.enabledDomains();
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} зеркало месяца: порталы не прочитаны — ${messageOf(error)}`,
            );
            return done;
        }
        for (const domain of domains) {
            if (await this.refreshDomain(domain, now)) done.push(domain);
        }
        return done;
    }

    private async refreshDomain(domain: string, now: Date): Promise<boolean> {
        const month = this.mirrors.currentMonth(domain, now);
        const markKey = `kpi-plans:mirror-month:${domain}:${month.from.slice(0, 7)}`;
        try {
            const claimed = await this.redisService
                .getClient()
                .set(
                    markKey,
                    '1',
                    'EX',
                    PLAN_MIRROR_MONTH_MARK_TTL_SECONDS,
                    'NX',
                );
            if (claimed !== 'OK') return false;
            const written = await this.mirrors.mirror(
                domain,
                { roster: true },
                PLAN_INDICATOR_CODE_LIST,
                now,
            );
            if (written > 0) return true;
            await this.redisService.getClient().del(markKey);
            return false;
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: зеркало месяца не записано — ${messageOf(error)}`,
            );
            return false;
        }
    }
}
