import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CallSource } from '@lib/core/call-context';
import { CronOncePerCluster } from '@lib/core/schedule';
import { RedisService } from '@lib/core/redis/redis.service';
import { acquireRedisLock } from '@lib/core/redis/redis-lock';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import { POZVON_RESCUE_CRON, POZVON_RESCUE_CRON_NAME } from '../pozvon.const';
import { PozvonSettingsReader } from '../services/pozvon-settings.reader';
import { PozvonRescueService } from './pozvon-rescue.service';

const LOCK_KEY = 'event-sales:pozvon-rescue-lock';
/**
 * Срок замка без продления: чуть меньше периода крона, чтобы упавший тик не
 * съел следующий. Живой тик замок продлевает (redis-lock.ts): пауза ядра
 * Битрикса при лимите времени метода длиннее срока.
 */
const LOCK_TTL_MS = 9 * 60_000;

/**
 * Крон подстраховки прозвона: раз в 10 минут, только на порталах с
 * включённой настройкой «Прозвон: подстраховка включена» и только в рабочее
 * время портала — досылка запускает робота, а звонить ночью нельзя. Метки
 * лежат в карточках и дождутся первого рабочего тика.
 *
 * Паттерн общий с подстраховкой ХО: Redis-лок от наложения тиков, падение
 * одного портала не роняет цикл.
 */
@Injectable()
export class PozvonRescueScheduler {
    private readonly logger = new Logger(PozvonRescueScheduler.name);

    constructor(
        private readonly redisService: RedisService,
        private readonly settings: PozvonSettingsReader,
        private readonly rescue: PozvonRescueService,
        private readonly workingHours: PortalWorkingHoursService,
    ) {}

    @CronOncePerCluster(POZVON_RESCUE_CRON_NAME)
    @Cron(POZVON_RESCUE_CRON, { name: POZVON_RESCUE_CRON_NAME })
    @CallSource(
        `cron:${POZVON_RESCUE_CRON_NAME}`,
        'Крон: подстраховка прозвона',
    )
    async tick(): Promise<void> {
        const domains = await this.settings.rescueDomains();
        if (!domains.length) return;
        const lock = await acquireRedisLock(this.redisService.getClient(), {
            key: LOCK_KEY,
            ttlMs: LOCK_TTL_MS,
            logger: this.logger,
            // Прошлая версия снимала замок DEL без токена: см. redis-lock.ts.
            restoreMissing: true,
        });
        if (!lock) {
            this.logger.warn(
                '[pozvon][подстраховка] предыдущий тик ещё идёт — пропуск',
            );
            return;
        }
        try {
            for (const domain of domains) {
                try {
                    if (!(await this.workingHours.isWorkingTime(domain))) {
                        this.logger.log(
                            `[pozvon][подстраховка] ${domain}: нерабочее время — пропуск`,
                            {
                                domain,
                            },
                        );
                        continue;
                    }
                    const run = await this.rescue.runForDomain(domain);
                    if (run.warnings.length) {
                        this.logger.warn(
                            `[pozvon][подстраховка] ${domain}: ${run.warnings.join('; ')}`,
                            {
                                domain,
                            },
                        );
                    }
                } catch (error) {
                    this.logger.error(
                        `[pozvon][подстраховка] ${domain} упала: ${(error as Error).message}`,
                        { telegram: true, domain },
                    );
                }
            }
        } finally {
            await lock.release();
        }
    }
}
