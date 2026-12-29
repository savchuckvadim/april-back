import { Injectable, Logger } from '@nestjs/common';
import dayjs, { Dayjs } from 'dayjs';
import { PBXService } from '@/modules/pbx/pbx.service';
import { BitrixService } from '@/modules/bitrix';
import { RedisService } from '@lib/core/redis/redis.service';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { parseBitrixField, parsePortalInput } from '@lib/shared/lib/date';
import { EnumColdCallEntityType } from '../../cold-hook-v2/dto/cold.dto';
import { XoLaunchRegistryService } from '../../shared/xo-dispatch/launch/xo-launch-registry.service';
import { xoLaunchEntityKey } from '../../shared/xo-dispatch/launch/xo-launch.rule';
import { tmcLaunchScope } from '../cold-hook-tmc.const';
import { TmcColdEntity, tmcColdFieldName } from '../lib/tmc-cold-fields';
import {
    decideTmcColdRescue,
    TMC_COLD_ALERT_TEXT,
    TmcColdRescueReason,
} from '../lib/tmc-cold-rescue.decision';
import { TmcColdIntakeService } from '../services/tmc-cold-intake.service';

type BxRow = Record<string, unknown>;

/** Настройки прогона из админки. */
export interface TmcColdRescueOptions {
    /** Кандидаты только в журнал. */
    dryRun: boolean;
    resendAfterMinutes: number;
    markerMaxAgeHours: number;
    /** ДД.ММ.ГГГГ ЧЧ:ММ по времени портала; пусто — без нижней даты. */
    markerSince: string;
    maxPerRun: number;
    maxAttempts: number;
}

export interface TmcColdRescueRun {
    resent: number;
    reasons: Partial<Record<TmcColdRescueReason, number>>;
}

/** Старше месяца метки не читаем вовсе: разбирать их уже поздно. */
const SEARCH_DEPTH_DAYS = 30;
const MEMORY_TTL_SEC = (SEARCH_DEPTH_DAYS + 5) * 24 * 60 * 60;

/**
 * Подстраховка обзвона ТМЦ на одном портале: компании и сделки, у которых
 * «поставлен в очередь» новее «отправлен», проходят тот же приём ещё раз.
 * Данные обзвона приём возьмёт из карточки.
 */
@Injectable()
export class TmcColdRescueService {
    private readonly logger = new Logger(TmcColdRescueService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly redis: RedisService,
        private readonly launches: XoLaunchRegistryService,
        private readonly intake: TmcColdIntakeService,
    ) {}

    async runForDomain(
        domain: string,
        options: TmcColdRescueOptions,
    ): Promise<TmcColdRescueRun> {
        const { bitrix, PortalModel: portal } = await this.pbx.init(domain);
        const run: TmcColdRescueRun = { resent: 0, reasons: {} };
        const alerts: string[] = [];
        for (const entity of ['company', 'deal'] as const) {
            await this.runEntity(
                { domain, bitrix, portal, entity, options, alerts },
                run,
            );
        }
        if (alerts.length) {
            this.logger.warn(
                `[обзвон ТМЦ] ${domain}: обзвон не поставлен, проверьте вручную — ${alerts.join('; ')}`,
                { telegram: true, domain },
            );
        }
        const reasons = Object.entries(run.reasons)
            .map(([reason, count]) => `${reason}=${count}`)
            .join(', ');
        this.logger.log(
            `[обзвон ТМЦ][подстраховка] ${domain}: дослано ${run.resent}${options.dryRun ? ' (холостой ход)' : ''}; ${reasons || 'меток нет'}`,
            { domain },
        );
        return run;
    }

    private async runEntity(
        ctx: {
            domain: string;
            bitrix: BitrixService;
            portal: PortalModel;
            entity: TmcColdEntity;
            options: TmcColdRescueOptions;
            alerts: string[];
        },
        run: TmcColdRescueRun,
    ): Promise<void> {
        const { domain, bitrix, portal, entity, options } = ctx;
        const queuedKey = tmcColdFieldName(portal, entity, 'queuedAt');
        const sentKey = tmcColdFieldName(portal, entity, 'sentAt');
        if (!queuedKey || !sentKey) {
            this.logger.warn(
                `[обзвон ТМЦ][подстраховка] ${domain}: на ${entity} нет полей «ОП ТМЦ ХО: поставлен в очередь» и «отправлен» — установите их`,
                { domain },
            );
            return;
        }
        const timezone = portal.getTimezone();
        const now = dayjs().tz(timezone);
        const since = this.since(options.markerSince, portal, now);
        const rows = await this.list(bitrix, entity, queuedKey, sentKey, since);
        if (!rows.length) return;

        const launchKey = (row: BxRow) =>
            xoLaunchEntityKey(entity, Number(row.ID));
        // Реестр не ответил — ждущий запуск не отличить от потерянного.
        const waiting = await this.launches.pending(
            tmcLaunchScope(domain),
            rows.map(launchKey),
        );
        if (!waiting) return;

        for (const row of rows) {
            const memory = `event-sales:cold-tmc:rescue:${domain}:${launchKey(row)}:${String(row[queuedKey])}`;
            const reason = decideTmcColdRescue({
                markers: {
                    queuedAt: parseBitrixField(row[queuedKey], timezone),
                    sentAt: parseBitrixField(row[sentKey], timezone),
                },
                awaitingQueue: waiting.has(launchKey(row)),
                attempts: Number((await this.client().get(memory)) ?? 0),
                maxAttempts: options.maxAttempts,
                resendBefore: now.subtract(
                    Math.max(1, options.resendAfterMinutes),
                    'minute',
                ),
                notBefore: now.subtract(
                    Math.max(1, options.markerMaxAgeHours),
                    'hour',
                ),
            });
            run.reasons[reason] = (run.reasons[reason] ?? 0) + 1;

            const alert = TMC_COLD_ALERT_TEXT[reason];
            if (alert && (await this.firstTime(`${memory}:alert`))) {
                ctx.alerts.push(`${launchKey(row)}: ${alert}`);
            }
            if (reason !== 'stuck' || run.resent >= options.maxPerRun) continue;

            run.resent += 1;
            this.logger.log(
                `[обзвон ТМЦ][подстраховка] ${domain} ${launchKey(row)}: ${options.dryRun ? 'дослали бы' : 'досылаем'}`,
                { domain },
            );
            if (options.dryRun) continue;
            await this.client()
                .multi()
                .incr(memory)
                .expire(memory, MEMORY_TTL_SEC)
                .exec();
            await this.intake.accept(domain, {
                entityType:
                    entity === 'company'
                        ? EnumColdCallEntityType.COMPANY
                        : EnumColdCallEntityType.DEAL,
                entityId: String(Number(row.ID)),
            });
        }
    }

    /** Карточки с меткой не раньше `since`. */
    private async list(
        bitrix: BitrixService,
        entity: TmcColdEntity,
        queuedKey: string,
        sentKey: string,
        since: Dayjs,
    ): Promise<BxRow[]> {
        const filter = {
            [`>=${queuedKey}`]: since.format('DD.MM.YYYY HH:mm:ss'),
        } as never;
        const select = ['ID', queuedKey, sentKey];
        const rows =
            entity === 'company'
                ? await bitrix.company.all(filter, select)
                : await bitrix.deal.all(filter, select);
        return rows as unknown as BxRow[];
    }

    /** Позднейшая из «месяц назад» и «учитывать метки начиная с». */
    private since(raw: string, portal: PortalModel, now: Dayjs): Dayjs {
        const depth = now.subtract(SEARCH_DEPTH_DAYS, 'day');
        if (!raw.trim()) return depth;
        const since = parsePortalInput(raw.trim(), portal.getTimezone());
        return since.isAfter(depth) ? since : depth;
    }

    private async firstTime(key: string): Promise<boolean> {
        return (
            (await this.client().set(key, '1', 'EX', MEMORY_TTL_SEC, 'NX')) !==
            null
        );
    }

    private client() {
        return this.redis.getClient();
    }
}
