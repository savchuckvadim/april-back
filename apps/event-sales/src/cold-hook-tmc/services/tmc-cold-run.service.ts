import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx/pbx.service';
import { PbxPresentationSmartService } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxZprSmartService } from '@lib/portal-lib/pbx/pbx-zpr-smart';
import {
    PortalAppSettingsService,
    XO_START_BASE_DEAL_TITLE_MODE,
} from '@lib/portal-lib/store/app-settings';
import { buildColdCallMissingNote } from '../../cold-hook-v2/lib/cold-call-intent';
import { buildColdNewDealClient } from '../../cold-hook-v2/lib/cold-new-deal-client';
import {
    ColdAddressedXoPlan,
    ColdAddressedXoV2Service,
} from '../../cold-hook-v2/services/addressed-xo/cold-addressed-xo.service';
import { ColdRelationsCloserV2Service } from '../../cold-hook-v2/services/relations/cold-relations-closer.service';
import { ColdRelationsCollectorV2Service } from '../../cold-hook-v2/services/relations/cold-relations-collector.service';
import { ColdLaunchGate } from '../../cold-hook-v2/services/silence/cold-launch-gate';
import { ColdStartSettingsReader } from '../../cold-hook-v2/services/silence/cold-start-settings.reader';
import { ColdTargetResolverV2Service } from '../../cold-hook-v2/services/target/cold-target-resolver.service';
import {
    ColdTarget,
    ResolvedColdTarget,
} from '../../cold-hook-v2/services/target/cold-target.types';
import {
    buildColdStartPushes,
    buildColdStartTimeline,
    ColdStartTimelineInput,
} from '../../cold-hook-v2/services/timeline/cold-start-timeline.formatter';
import { ColdStartNotifyV2Service } from '../../cold-hook-v2/services/timeline/cold-start-notify.service';
import { ColdStartTimelineV2Service } from '../../cold-hook-v2/services/timeline/cold-start-timeline.service';
import { IColdCallData } from '../../cold-hook-v2/type/cold-hook-silence.interface';
import { LeadRequestAcceptService } from '../../lead-request/services/lead-request-accept.service';
import { SalesBatchGroupBuffer } from '../../shared/batch';
import { UserNameResolver } from '../../shared/lead-request/user-name.resolver';
import { XoLaunchRegistryService } from '../../shared/xo-dispatch/launch/xo-launch-registry.service';
import { XO_LAUNCH_REPEAT_NOTE } from '../../shared/xo-dispatch/launch/xo-launch.rule';
import { tmcLaunchScope } from '../cold-hook-tmc.const';
import { resolveTmcColdData } from '../lib/tmc-cold-data';
import { TMC_COLD_START_DECISION } from '../lib/tmc-cold-mode';
import { TmcColdCardWriter, tmcColdEntry } from './tmc-cold-card.writer';
import { TmcColdStep } from './tmc-cold-step';
import { TmcColdWorkWriter } from './tmc-cold-work.writer';

/** Обзвон не ставится: пояснение в карточку запуска. */
interface SkippedLaunch {
    kind: 'skipped';
    target: ColdTarget;
    note: string;
}

interface ReadyLaunch {
    kind: 'ready';
    target: ResolvedColdTarget;
    addressed: ColdAddressedXoPlan;
    note: ColdStartTimelineInput;
}

type PreparedLaunch = SkippedLaunch | ReadyLaunch;

/**
 * Одно окно обзвона ТМЦ. Две фазы, как у обзвона отдела продаж: сначала всё
 * чтение и закрытие, потом вся запись одним буфером — чтение между записями
 * увезло бы чужие команды своим пакетом.
 *
 * Сбой одного клиента остальных не задевает: отметки «отправлен» у него нет,
 * его дошлёт подстраховка.
 */
@Injectable()
export class TmcColdRunService {
    private readonly logger = new Logger(TmcColdRunService.name);
    private readonly settings: ColdStartSettingsReader;

    constructor(
        private readonly pbx: PBXService,
        private readonly presSmart: PbxPresentationSmartService,
        private readonly zprSmart: PbxZprSmartService,
        private readonly userNames: UserNameResolver,
        appSettings: PortalAppSettingsService,
        private readonly launches: XoLaunchRegistryService,
    ) {
        this.settings = new ColdStartSettingsReader(appSettings);
    }

    async run(
        domain: string,
        hooks: Record<string, IColdCallData>,
    ): Promise<void> {
        const gate = new ColdLaunchGate(this.launches, tmcLaunchScope(domain));
        try {
            await this.process(domain, hooks, gate);
        } finally {
            await gate.clearPending(hooks);
        }
    }

    private async process(
        domain: string,
        hooks: Record<string, IColdCallData>,
        gate: ColdLaunchGate,
    ): Promise<void> {
        const { bitrix, PortalModel: portal } = await this.pbx.init(domain);
        const companyFollows =
            await this.settings.companyFollowsResponsible(domain);
        const addressedXo = new ColdAddressedXoV2Service(
            portal,
            bitrix,
            new LeadRequestAcceptService(this.pbx, this.userNames),
            companyFollows,
        );
        const collector = new ColdRelationsCollectorV2Service(portal, bitrix);
        const step = new TmcColdStep(
            domain,
            portal,
            bitrix,
            this.userNames,
            new ColdRelationsCloserV2Service(portal, bitrix),
            addressedXo,
        );
        const smarts = {
            pres: await this.presSmart.resolveInfo(domain),
            zpr: await this.zprSmart.resolveInfo(domain),
        };
        const work = new TmcColdWorkWriter(bitrix, portal, {
            writeOpHistory: !(await this.settings.opHistoryLegacy(domain)),
            companyFollows,
        });

        // ===== Чтение, решение, закрытие старых хвостов =====
        const targets = await new ColdTargetResolverV2Service(
            portal,
            bitrix,
        ).resolve(hooks);
        const { proceed, repeated } = await gate.split(targets);
        const failed: ColdTarget[] = [];

        const prepare = async (target: ColdTarget): Promise<PreparedLaunch> => {
            const { entity, row } = tmcColdEntry(target);
            const resolution = resolveTmcColdData({
                hook: target.hook,
                row,
                entity,
                portal,
            });
            if (!resolution.data) {
                const note = buildColdCallMissingNote(resolution.missing);
                return { kind: 'skipped', target, note };
            }
            const resolved = { ...target, hook: resolution.data };
            const verdict = await step.prepare(
                resolved,
                await collector.collect(resolved, smarts),
            );
            if (verdict.kind === 'skipped') {
                return { kind: 'skipped', target, note: verdict.note };
            }
            const responsibleId = Number(resolved.hook.responsible);
            return {
                kind: 'ready',
                target: resolved,
                addressed: verdict.addressed,
                note: {
                    domain,
                    target: resolved,
                    decision: TMC_COLD_START_DECISION,
                    closed: verdict.closed,
                    responsibleId,
                    names: await this.userNames.resolve(domain, bitrix, [
                        responsibleId,
                    ]),
                },
            };
        };
        const prepared: PreparedLaunch[] = repeated.map(target => ({
            kind: 'skipped',
            target,
            note: XO_LAUNCH_REPEAT_NOTE,
        }));
        for (const target of proceed) {
            try {
                prepared.push(await prepare(target));
            } catch (error) {
                failed.push(target);
                this.warnFailed(domain, target, error);
            }
        }

        // ===== Запись одним буфером =====
        const timeline = new ColdStartTimelineV2Service(bitrix);
        const card = new TmcColdCardWriter(bitrix, portal, timeline);
        const buffer = new SalesBatchGroupBuffer(bitrix, { strict: true });
        const done: PreparedLaunch[] = [];
        for (const item of prepared) {
            try {
                if (item.kind === 'skipped') {
                    card.queueNote(item.target, item.note, buffer);
                } else {
                    timeline.queue(
                        item.target.hookKey,
                        buildColdStartTimeline(item.note),
                        buffer,
                    );
                    await work.write(
                        item.target,
                        buildColdNewDealClient(
                            item.target,
                            item.addressed.contactIds,
                            XO_START_BASE_DEAL_TITLE_MODE.client,
                        ),
                        buffer,
                    );
                    await addressedXo.queue(
                        item.target.hookKey,
                        item.addressed,
                        item.note.responsibleId,
                        item.note.names,
                        buffer,
                    );
                }
                card.queueDone(item.target, buffer);
                await buffer.endGroup();
                done.push(item);
            } catch (error) {
                // Полгруппы не должны уехать со следующим клиентом.
                buffer.discardGroup();
                failed.push(item.target);
                this.warnFailed(domain, item.target, error);
            }
        }
        await buffer.flush();
        // Повторы не «завершаем»: завершён тот запуск, который они повторяли.
        const repeatedKeys = new Set(repeated.map(target => target.hookKey));
        await gate.markDone(
            done
                .map(item => item.target)
                .filter(target => !repeatedKeys.has(target.hookKey)),
        );

        const notify = new ColdStartNotifyV2Service(bitrix);
        const ready = done.filter(item => item.kind === 'ready');
        for (const item of ready) {
            await notify.send(buildColdStartPushes(item.note));
        }
        this.logger.log(
            `[обзвон ТМЦ] ${domain}: запусков ${Object.keys(hooks).length}, поставлено ${ready.length}, ` +
                `с пояснением ${done.length - ready.length}, сбоев ${failed.length}`,
            { domain },
        );
    }

    private warnFailed(
        domain: string,
        target: ColdTarget,
        error: unknown,
    ): void {
        const { entityType, entityId } = target.hook;
        this.logger.warn(
            `[обзвон ТМЦ] ${domain} ${entityType}=${entityId}: сбой, дошлёт подстраховка (${(error as Error).message})`,
            { telegram: true, domain },
        );
    }
}
