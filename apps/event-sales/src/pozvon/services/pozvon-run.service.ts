import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BitrixService } from '@/modules/bitrix';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { PozvonPlanDto, PozvonRunMode } from '../dto/pozvon.dto';
import { PozvonOptions } from '../lib/pozvon-options';
import { planPozvon, PozvonPlan, toPozvonRows } from '../lib/pozvon-plan';
import { PozvonTarget, pozvonTargetKey } from '../lib/pozvon-targets';
import { PozvonClientLoader } from './pozvon-client.loader';
import { PozvonMarkerWriter } from './pozvon-marker.writer';
import { PozvonPlanWriter } from './pozvon-plan.writer';
import { PozvonSettingsReader } from './pozvon-settings.reader';

/** Сколько строк разбора кладём в ответ ручки (полный журнал — в лог). */
const RESPONSE_ROWS_LIMIT = 50;

/** Как вести прогон. */
export interface PozvonRunScope {
    /** Подпись в журнале: «окно», «пачка 3/40». */
    label: string;
    /** «Перезапустить всех»: ушедших из стадий прозвона не отправлять. */
    restartOnly?: boolean;
    /** Стереть метку «поставлен в очередь» у отработавших целей. */
    clearMarkers?: boolean;
}

/** Итог прогона: разбор и судьба каждой цели. */
export interface PozvonRunResult {
    plan: PozvonPlanDto;
    /** Цели, по которым прозвон отработал (метка стирается). */
    settled: PozvonTarget[];
    /** Цели, по которым запись упала (метка остаётся — дошлёт подстраховка). */
    failed: PozvonTarget[];
}

/**
 * Прогон прозвона по целям: разбор, затем запись. Общий для окна запусков
 * из сущностей и для части «перезапустить всех» — разница только в
 * `PozvonRunScope`.
 *
 * Сам по себе порядок не держит: вызывается из очередей модуля под кассой
 * портала (`PozvonLaneGate`), поэтому два прогона по одному порталу не идут
 * одновременно. Битрикс берётся на прогон, в `this` не хранится (CLAUDE.md).
 */
@Injectable()
export class PozvonRunService {
    private readonly logger = new Logger(PozvonRunService.name);

    constructor(
        private readonly pbxService: PBXService,
        private readonly settings: PozvonSettingsReader,
    ) {}

    /** Разбор без записи — для `mode=preview`. Цели не заданы — вся пачка. */
    async preview(
        domain: string,
        targets: readonly PozvonTarget[] | 'restart-all',
    ): Promise<PozvonPlanDto> {
        const { bitrix, PortalModel: portal } =
            await this.pbxService.init(domain);
        const options = await this.settings.options(domain);
        if (!options.stage) return this.emptyPlan(domain, 'preview', OFF_TEXT);
        const loader = new PozvonClientLoader(bitrix, portal, domain);
        const list =
            targets === 'restart-all'
                ? await loader.restartAllTargets(options)
                : targets;
        const { clients } = await loader.load(list);
        const plan = planPozvon(clients, options, {
            restartOnly: targets === 'restart-all',
        });
        this.logPlan(domain, 'preview', plan);
        return this.toDto(domain, 'preview', plan, null);
    }

    /** Боевой прогон по целям. */
    async run(
        domain: string,
        targets: readonly PozvonTarget[],
        scope: PozvonRunScope,
    ): Promise<PozvonRunResult> {
        const { bitrix, PortalModel: portal } =
            await this.pbxService.init(domain);
        const options = await this.settings.options(domain);
        if (!options.stage) {
            // Метки стираем: досылать бессмысленно, пока режим выключен, а
            // висящие метки крон слал бы раз в 10 минут трое суток.
            this.logger.error(
                `[pozvon] ${domain} ${scope.label}: прозвон выключен (не задана стадия запуска) — ` +
                    `запусков ${targets.length}, ничего не сделано`,
                { telegram: true, domain },
            );
            await this.clear(bitrix, portal, domain, scope, targets);
            return {
                plan: this.emptyPlan(domain, 'write', OFF_TEXT),
                settled: [...targets],
                failed: [],
            };
        }

        const loader = new PozvonClientLoader(bitrix, portal, domain);
        const { clients, clientKeyOf, ignored } = await loader.load(targets);
        for (const entry of ignored) {
            this.logger.log(
                `[pozvon][разбор] ${domain} ${entry.targetKey}: ${entry.reason}`,
                { domain },
            );
        }
        const plan = planPozvon(clients, options, {
            restartOnly: scope.restartOnly,
        });
        this.logPlan(domain, scope.label, plan);

        const ok = await new PozvonPlanWriter(bitrix, portal, domain).write(
            options,
            plan,
            {
                botUserId: await this.settings.botUserId(domain),
                now: BitrixDateTime.now(portal.getTimezone()).toCrmDateTime(),
            },
        );
        const settled: PozvonTarget[] = [];
        const failed: PozvonTarget[] = [];
        for (const target of targets) {
            const clientKey = clientKeyOf.get(pozvonTargetKey(target));
            // Цель без клиента (сделка не найдена, чужая воронка) — делать
            // нечего, это тоже «отработал».
            if (clientKey === undefined || ok.get(clientKey) !== false)
                settled.push(target);
            else failed.push(target);
        }
        if (failed.length) {
            this.logger.warn(
                `[pozvon] ${domain} ${scope.label}: не записалось по ${failed.length} — ` +
                    `${failed.map(pozvonTargetKey).join(', ')}; метка остаётся для подстраховки`,
                { domain },
            );
        }
        await this.clear(bitrix, portal, domain, scope, settled);
        return {
            plan: this.toDto(
                domain,
                'write',
                plan,
                this.warningOf(options, plan),
            ),
            settled,
            failed,
        };
    }

    private async clear(
        bitrix: BitrixService,
        portal: PortalModel,
        domain: string,
        scope: PozvonRunScope,
        targets: readonly PozvonTarget[],
    ): Promise<void> {
        if (!scope.clearMarkers) return;
        await new PozvonMarkerWriter(bitrix, portal, domain).clear(targets);
    }

    /** Полный журнал разбора — в лог: по нему владелец видит, что будет. */
    private logPlan(domain: string, label: string, plan: PozvonPlan): void {
        this.logger.log(
            `[pozvon][разбор] ${domain} ${label}: всего ${plan.items.length}, отправка ${plan.toSend}, ` +
                `перезапуск ${plan.toRestart}, пропуск ${plan.skipped}`,
            { domain },
        );
        for (const item of plan.items) {
            this.logger.log(
                `[pozvon][разбор] ${domain} ${item.key}: ${item.note}`,
                {
                    domain,
                    companyId: item.companyId,
                },
            );
        }
    }

    private warningOf(options: PozvonOptions, plan: PozvonPlan): string | null {
        return !options.restartStage && plan.toRestart > 0
            ? 'Перезапуск пропущен: не задана промежуточная стадия (настройка «Прозвон: промежуточная стадия для перезапуска»).'
            : null;
    }

    private toDto(
        domain: string,
        mode: PozvonRunMode,
        plan: PozvonPlan,
        warning: string | null,
    ): PozvonPlanDto {
        return {
            domain,
            mode,
            total: plan.items.length,
            toSend: plan.toSend,
            toRestart: plan.toRestart,
            skipped: plan.skipped,
            rows: toPozvonRows(plan.items).slice(0, RESPONSE_ROWS_LIMIT),
            warning:
                warning ??
                (plan.items.length
                    ? null
                    : 'Клиентов для прозвона не нашлось.'),
        };
    }

    private emptyPlan(
        domain: string,
        mode: PozvonRunMode,
        warning: string,
    ): PozvonPlanDto {
        return {
            domain,
            mode,
            total: 0,
            toSend: 0,
            toRestart: 0,
            skipped: 0,
            rows: [],
            warning,
        };
    }
}

const OFF_TEXT =
    'Прозвон на портале выключен: не задана стадия запуска автодозвона ' +
    '(настройка «Прозвон: стадия запуска автодозвона»).';
