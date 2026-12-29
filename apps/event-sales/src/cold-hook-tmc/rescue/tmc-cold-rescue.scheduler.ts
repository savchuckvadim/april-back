import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CallSource } from '@lib/core/call-context';
import { acquireRedisLock } from '@lib/core/redis/redis-lock';
import { RedisService } from '@lib/core/redis/redis.service';
import { CronOncePerCluster } from '@lib/core/schedule';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import {
    TMC_COLD_RESCUE_CRON,
    TMC_COLD_RESCUE_CRON_NAME,
} from '../cold-hook-tmc.const';
import { TmcColdRescueService } from './tmc-cold-rescue.service';

const LOCK_KEY = 'event-sales:cold-call-tmc-rescue-lock';
const LOCK_TTL_MS = 25 * 60_000;

/**
 * Крон подстраховки обзвона ТМЦ: порталы с включённой настройкой, только в
 * рабочее время — досылка ставит задачу живому сотруднику. Сбой одного
 * портала остальных не останавливает.
 */
@Injectable()
export class TmcColdRescueScheduler {
    private readonly logger = new Logger(TmcColdRescueScheduler.name);

    constructor(
        private readonly redis: RedisService,
        private readonly appSettings: PortalAppSettingsService,
        private readonly workingHours: PortalWorkingHoursService,
        private readonly rescue: TmcColdRescueService,
    ) {}

    @CronOncePerCluster(TMC_COLD_RESCUE_CRON_NAME)
    @Cron(TMC_COLD_RESCUE_CRON, { name: TMC_COLD_RESCUE_CRON_NAME })
    @CallSource(
        `cron:${TMC_COLD_RESCUE_CRON_NAME}`,
        'Крон: подстраховка обзвона ТМЦ',
    )
    async tick(): Promise<void> {
        const domains = await this.enabledDomains();
        if (!domains.length) return;
        const lock = await acquireRedisLock(this.redis.getClient(), {
            key: LOCK_KEY,
            ttlMs: LOCK_TTL_MS,
            logger: this.logger,
        });
        if (!lock) return;
        try {
            for (const domain of domains) await this.runDomain(domain);
        } finally {
            await lock.release();
        }
    }

    private async runDomain(domain: string): Promise<void> {
        try {
            if (!(await this.workingHours.isWorkingTime(domain))) return;
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            await this.rescue.runForDomain(domain, {
                dryRun: settings.coldTmcRescueDryRun,
                resendAfterMinutes: settings.coldTmcRescueResendAfterMinutes,
                markerMaxAgeHours: settings.coldTmcRescueMarkerMaxAgeHours,
                markerSince: settings.coldTmcRescueMarkerSince,
                maxPerRun: settings.coldTmcRescueMaxPerRun,
                maxAttempts: settings.coldTmcRescueMaxAttempts,
            });
        } catch (error) {
            this.logger.error(
                `[обзвон ТМЦ][подстраховка] ${domain}: ${(error as Error).message}`,
                { telegram: true, domain },
            );
        }
    }

    private async enabledDomains(): Promise<string[]> {
        const { code } =
            PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.eventSales]
                .coldTmcRescueEnabled;
        try {
            const rows = await this.appSettings.listByAppCode(
                EnumPortalAppCode.eventSales,
            );
            return rows
                .filter(row => row.settings[code] === true)
                .map(row => row.domain);
        } catch (error) {
            this.logger.error(
                `[обзвон ТМЦ][подстраховка] настройки порталов не прочитаны: ${(error as Error).message}`,
                { telegram: true },
            );
            return [];
        }
    }
}
