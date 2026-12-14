import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CallSource } from '@lib/core/call-context';
import { RedisService } from '@lib/core/redis/redis.service';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    InitDealRescueOptions,
    InitDealRescueService,
} from './init-deal-rescue.service';
import { CronOncePerCluster } from '@lib/core/schedule';

/** Имя крона — его ищут в логе и в каталоге хуков админки. */
export const INIT_DEAL_RESCUE_CRON_NAME = 'konstructor-init-deal-rescue';

/**
 * Каждые 15 минут, в :04/:19/:34/:49 — мимо минут подстраховок event-sales
 * (STAGGERED_HALF_HOUR_CRON): лимит запросов к порталу у приложений общий.
 */
export const INIT_DEAL_RESCUE_CRON = '0 4,19,34,49 * * * *';

const LOCK_KEY = 'konstructor:init-deal-rescue-lock';
const LOCK_TTL_SEC = 12 * 60;

const SCHEMA = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.konstructor];

/** Число из настройки; пусто или мусор — дефолт схемы. */
const positive = (raw: unknown, fallback: number): number => {
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : fallback;
};

/**
 * Планировщик подстраховки сервисной сделки после поставки.
 *
 * Паттерн общий с подстраховками event-sales (ХО, согласования ТМЦ):
 * Redis-лок от наложения тиков, порталы — по флагу в настройках приложения
 * konstructor (portal_app_settings), настройки перечитываются на домен,
 * падение одного домена не роняет цикл. Рабочее время не проверяется:
 * заявку закрывают днём, и догнать упавший вызов нужно сразу.
 *
 * Живёт в konstructor рядом с воркером очереди service-deals: перезапуск
 * идёт той же джобой, что ставит робот.
 */
@Injectable()
export class InitDealRescueScheduler {
    private readonly logger = new Logger(InitDealRescueScheduler.name);

    constructor(
        private readonly redisService: RedisService,
        private readonly rescueService: InitDealRescueService,
        private readonly appSettings: PortalAppSettingsService,
    ) {}

    @CronOncePerCluster(INIT_DEAL_RESCUE_CRON_NAME)
    @Cron(INIT_DEAL_RESCUE_CRON, { name: INIT_DEAL_RESCUE_CRON_NAME })
    @CallSource(
        'cron:init-deal-rescue',
        'Крон: подстраховка сервисной сделки после поставки',
    )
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
                'Предыдущий тик подстраховки сервисной сделки ещё выполняется — пропуск',
            );
            return;
        }

        try {
            for (const domain of domains) {
                try {
                    const settings = await this.appSettings.resolve(
                        domain,
                        EnumPortalAppCode.konstructor,
                    );
                    if (!settings.initDealRescueEnabled) continue;
                    const options: InitDealRescueOptions = {
                        dryRun: Boolean(settings.initDealRescueDryRun),
                        graceMinutes: positive(
                            settings.initDealRescueGraceMinutes,
                            SCHEMA.initDealRescueGraceMinutes.default,
                        ),
                        lookbackHours: positive(
                            settings.initDealRescueLookbackHours,
                            SCHEMA.initDealRescueLookbackHours.default,
                        ),
                        maxPerRun: positive(
                            settings.initDealRescueMaxPerRun,
                            SCHEMA.initDealRescueMaxPerRun.default,
                        ),
                    };
                    const run = await this.rescueService.runForDomain(
                        domain,
                        options,
                    );
                    if (run.dispatched || run.dryRun) {
                        this.logger.log(
                            `[init-deal-rescue] ${domain}: заявок ${run.candidates}, ` +
                                `перезапущено ${run.dispatched}, холостой ход ${run.dryRun}, ` +
                                `пропущено ${JSON.stringify(run.skipped)}`,
                        );
                    }
                    if (run.warnings.length) {
                        this.logger.warn(
                            `[init-deal-rescue] ${domain}: ${run.warnings.join('; ')}`,
                        );
                    }
                } catch (error) {
                    this.logger.error(
                        `Подстраховка сервисной сделки ${domain} упала: ${(error as Error).message}`,
                        { telegram: true, domain },
                    );
                }
            }
        } finally {
            await redis.del(LOCK_KEY).catch(() => undefined);
        }
    }

    /** Домены с включённой подстраховкой; недоступность БД → тик пропущен. */
    private async resolveEnabledDomains(): Promise<string[]> {
        try {
            const rows = await this.appSettings.listByAppCode(
                EnumPortalAppCode.konstructor,
            );
            const enabledKey = SCHEMA.initDealRescueEnabled.code;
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
