import { Injectable, Logger } from '@nestjs/common';
import dayjs, { Dayjs } from 'dayjs';
import { PBXService } from '@/modules/pbx';
import { BitrixService } from '@/modules/bitrix';
import { RedisService } from '@lib/core/redis/redis.service';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { ETimeZone, parseBitrixField } from '@lib/shared/lib/date';
import {
    decidePozvonRescue,
    POZVON_RESCUE_REASON_TEXT,
    PozvonRescueReason,
} from '../lib/pozvon-rescue.decision';
import {
    POZVON_FIELD_CODES,
    PozvonFieldEntity,
    pozvonFieldKey,
} from '../lib/pozvon-trace';
import { PozvonTarget, pozvonTargetKey } from '../lib/pozvon-targets';
import { PozvonIntakeService } from '../services/pozvon-intake.service';
import { PozvonLaunchRegistry } from '../services/pozvon-launch.registry';

type BxRow = Record<string, unknown>;

/** Сколько помним «по этой метке уже досылали» и «о ней уже тревожили». */
const ONCE_TTL_SEC = 4 * 24 * 60 * 60;
const RESENT_PREFIX = 'event-sales:pozvon:rescue-resent';
const ALERTED_PREFIX = 'event-sales:pozvon:rescue-alerted';

/** Итог прогона подстраховки по порталу. */
export interface PozvonRescueRun {
    /** Сколько досылок по каждой причине. */
    byReason: Partial<Record<PozvonRescueReason, number>>;
    resent: number;
    warnings: string[];
}

/**
 * Подстраховка прозвона по одному порталу: находит компании и сделки с
 * непустой меткой «ОП Прозвон: поставлен в очередь» и досылает потерянные
 * запуски тем же путём, что вебхук (окно тишины → очередь → касса).
 *
 * Каждую метку досылает НЕ БОЛЬШЕ ОДНОГО РАЗА. Висит после досылки —
 * запуск не теряется, а падает каждый раз (или метка не стирается), и
 * повторять досылку значило бы перезапускать робота каждые 10 минут.
 * Такие уходят одной тревогой в Telegram.
 */
@Injectable()
export class PozvonRescueService {
    private readonly logger = new Logger(PozvonRescueService.name);

    constructor(
        private readonly pbxService: PBXService,
        private readonly redis: RedisService,
        private readonly registry: PozvonLaunchRegistry,
        private readonly intake: PozvonIntakeService,
    ) {}

    async runForDomain(domain: string): Promise<PozvonRescueRun> {
        const { bitrix, PortalModel: portal } =
            await this.pbxService.init(domain);
        const timezone = portal.getTimezone();
        const now = dayjs().tz(timezone);
        const run: PozvonRescueRun = { byReason: {}, resent: 0, warnings: [] };
        const toAlert: string[] = [];
        for (const entity of ['company', 'deal'] as const) {
            await this.runEntity(
                bitrix,
                portal,
                domain,
                entity,
                timezone,
                now,
                run,
                toAlert,
            );
        }
        if (toAlert.length) {
            this.logger.warn(
                `[pozvon][подстраховка] ${domain}: прозвон не отработал и досылать не будем — ` +
                    `${toAlert.join('; ')}. Проверьте этих клиентов вручную.`,
                { telegram: true, domain },
            );
        }
        this.logger.log(
            `[pozvon][подстраховка] ${domain}: дослано ${run.resent}; ` +
                Object.entries(run.byReason)
                    .map(([reason, count]) => `${reason}=${count}`)
                    .join(', '),
            { domain },
        );
        return run;
    }

    private async runEntity(
        bitrix: BitrixService,
        portal: PortalModel,
        domain: string,
        entity: PozvonFieldEntity,
        timezone: ETimeZone,
        now: Dayjs,
        run: PozvonRescueRun,
        toAlert: string[],
    ): Promise<void> {
        const key = pozvonFieldKey(portal, entity, POZVON_FIELD_CODES.queuedAt);
        if (!key) {
            run.warnings.push(
                `поле «ОП Прозвон: поставлен в очередь» на ${entity} не установлено`,
            );
            return;
        }
        const rows = await this.listMarked(bitrix, entity, key, run);
        if (!rows.length) return;
        const targets: PozvonTarget[] = rows.map(row =>
            entity === 'company'
                ? { companyId: Number(row.ID) }
                : { dealId: Number(row.ID) },
        );
        const pending = await this.registry.pending(domain, targets);
        if (pending === null) {
            run.warnings.push(
                `список «принято» не прочитан — ${entity} пропущены до следующего тика`,
            );
            return;
        }
        for (let i = 0; i < rows.length; i++) {
            const target = targets[i];
            const value = rows[i][key];
            const raw = typeof value === 'string' ? value : '';
            const targetKey = pozvonTargetKey(target);
            const resentKey = `${RESENT_PREFIX}:${domain.replace(/\./g, '_')}:${targetKey}:${raw}`;
            const verdict = decidePozvonRescue({
                queuedAt: parseBitrixField(raw, timezone),
                awaitingQueue: pending.has(targetKey),
                alreadyResent:
                    (await this.redis.getClient().exists(resentKey)) === 1,
                now,
            });
            run.byReason[verdict.reason] =
                (run.byReason[verdict.reason] ?? 0) + 1;
            if (verdict.resend) {
                await this.redis
                    .getClient()
                    .set(resentKey, '1', 'EX', ONCE_TTL_SEC);
                await this.intake.accept(domain, target, 'rescue');
                run.resent++;
                this.logger.log(
                    `[pozvon][подстраховка] ${domain} ${targetKey}: повтор — ${POZVON_RESCUE_REASON_TEXT[verdict.reason]} (метка ${raw})`,
                    { domain },
                );
                continue;
            }
            if (
                verdict.reason === 'too-old' ||
                verdict.reason === 'already-resent'
            ) {
                if (await this.firstAlert(domain, targetKey, raw)) {
                    toAlert.push(
                        `${targetKey}: ${POZVON_RESCUE_REASON_TEXT[verdict.reason]}`,
                    );
                }
            }
        }
    }

    /** Строки с непустой меткой. Сбой выборки — предупреждение, не падение. */
    private async listMarked(
        bitrix: BitrixService,
        entity: PozvonFieldEntity,
        key: string,
        run: PozvonRescueRun,
    ): Promise<BxRow[]> {
        const filter = { [`!${key}`]: '' } as never;
        try {
            const rows =
                entity === 'company'
                    ? await bitrix.company.all(filter, ['ID', key])
                    : await bitrix.deal.all(filter, ['ID', key]);
            return rows as unknown as BxRow[];
        } catch (error) {
            run.warnings.push(
                `${entity}: выборка меток не прочитана — ${(error as Error).message}`,
            );
            return [];
        }
    }

    /** true — о этой метке тревожим впервые (дальше — молчим 4 дня). */
    private async firstAlert(
        domain: string,
        targetKey: string,
        raw: string,
    ): Promise<boolean> {
        const key = `${ALERTED_PREFIX}:${domain.replace(/\./g, '_')}:${targetKey}:${raw}`;
        const set = await this.redis
            .getClient()
            .set(key, '1', 'EX', ONCE_TTL_SEC, 'NX');
        return set !== null;
    }
}
