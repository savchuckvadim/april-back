import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CallSource } from '@lib/core/call-context';
import { RedisService } from '@lib/core/redis/redis.service';
import { CronOncePerCluster } from '@lib/core/schedule';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { STAGGERED_HALF_HOUR_CRON } from '../../shared/cron/staggered-crons.const';
import { TmcRequestWatchService } from './tmc-request-watch.service';

const LOCK_KEY = 'event-sales:tmc-request-watch-lock';
const LOCK_TTL_SEC = 25 * 60;
const SCHEMA = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.eventSales];

/** Число из настройки; пусто или мусор — дефолт схемы. */
const positive = (raw: unknown, fallback: number): number => {
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : fallback;
};

/**
 * Планировщик присмотра за заявками ТМЦ. Устроен как подстраховка
 * согласования: Redis-лок, настройки на домен, падение одного портала
 * остальным не мешает.
 */
@Injectable()
export class TmcRequestWatchScheduler {
    private readonly logger = new Logger(TmcRequestWatchScheduler.name);

    constructor(
        private readonly redisService: RedisService,
        private readonly watch: TmcRequestWatchService,
        private readonly appSettings: PortalAppSettingsService,
    ) {}

    @CronOncePerCluster('tmc-request-watch')
    @Cron(STAGGERED_HALF_HOUR_CRON.tmcRequestWatch, {
        name: 'tmc-request-watch',
    })
    @CallSource('cron:tmc-request-watch', 'Крон: присмотр за заявками ТМЦ')
    async tick(): Promise<void> {
        const domains = await this.resolveEnabledDomains();
        if (!domains.length) return;
        const redis = this.redisService.getClient();
        const locked = await redis.set(
            LOCK_KEY,
            String(process.pid),
            'EX',
            LOCK_TTL_SEC,
            'NX',
        );
        if (!locked) {
            this.logger.warn(
                'Предыдущий тик присмотра за заявками ТМЦ ещё выполняется — пропуск',
            );
            return;
        }
        try {
            for (const domain of domains) await this.runDomain(domain);
        } finally {
            await redis.del(LOCK_KEY).catch(() => undefined);
        }
    }

    private async runDomain(domain: string): Promise<void> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            if (!settings.tmcRequestWatchEnabled) return;
            const dryRun = Boolean(settings.tmcRequestWatchDryRun);
            const run = await this.watch.runForDomain(domain, {
                dryRun,
                lookbackHours: positive(
                    settings.tmcRequestWatchLookbackHours,
                    SCHEMA.tmcRequestWatchLookbackHours.default,
                ),
                maxPerRun: positive(
                    settings.tmcRequestWatchMaxPerRun,
                    SCHEMA.tmcRequestWatchMaxPerRun.default,
                ),
            });
            if (run.rejected || run.reminded || run.caughtUp) {
                this.logger.log(
                    `[tmc-request-watch] ${domain}: ${dryRun ? 'холостой ход, ' : ''}` +
                        `отклонено ${run.rejected}, напоминаний ${run.reminded}, ` +
                        `сделок догнали ${run.caughtUp}`,
                );
            }
            if (run.warnings.length) {
                this.logger.warn(
                    `[tmc-request-watch] ${domain}: ${run.warnings.join('; ')}`,
                );
            }
        } catch (error) {
            this.logger.error(
                `Присмотр за заявками ТМЦ ${domain} упал: ${(error as Error).message}`,
                { telegram: true, domain },
            );
        }
    }

    /** Порталы с включённым присмотром; недоступность БД → тик пропущен. */
    private async resolveEnabledDomains(): Promise<string[]> {
        try {
            const rows = await this.appSettings.listByAppCode(
                EnumPortalAppCode.eventSales,
            );
            const enabledKey = SCHEMA.tmcRequestWatchEnabled.code;
            return rows
                .filter(row => row.settings[enabledKey] === true)
                .map(row => row.domain);
        } catch (error) {
            this.logger.error(
                `Порталы из portal_app_settings не прочитаны: ${(error as Error).message} — тик пропущен`,
                { telegram: true },
            );
            return [];
        }
    }
}
