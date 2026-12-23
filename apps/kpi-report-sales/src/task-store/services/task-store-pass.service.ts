import { Injectable, Logger } from '@nestjs/common';
import type { BitrixService } from '@lib/bitrix';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import {
    KPI_TASK_STORE_JOB_KIND,
    KPI_TASK_SYNC_STATUS,
    KpiTaskFactRepository,
    KpiTaskSyncRepository,
    type KpiTaskStoreJobKind,
    type KpiTaskSyncState,
} from '@lib/kpi-task-store';
import type { ETimeZone } from '@lib/shared/lib/date';
import { PBXService } from '@/modules/pbx';
import { describeTaskStoreLockHolder } from '../lib/task-store-lock-value.util';
import { passHead, passLine } from '../lib/task-store-log.util';
import {
    KPI_TASK_STORE_PASS_OUTCOME,
    type KpiTaskStorePass,
    type KpiTaskStorePassReport,
    type KpiTaskStorePassResult,
} from '../lib/task-store-pass.types';
import {
    createPassReader,
    isQuietPassFailure,
    passFailureMessage,
    passResult,
} from '../lib/task-store-pass.util';
import { passSkipReason, resolvePassKind } from '../lib/task-store-plan.util';
import { KpiTaskStoreDeltaPass } from '../use-cases/task-store-delta.pass';
import { KpiTaskStoreFullPass } from '../use-cases/task-store-full.pass';
import { KpiTaskStoreOpenPass } from '../use-cases/task-store-open.pass';
import type { KpiTaskStoreReader } from '../use-cases/task-store.reader';
import {
    KpiTaskStoreLockService,
    type KpiTaskStoreLockWait,
} from './task-store-lock.service';

/** Тем же инстансом после удачного прохода (прогрев истории задач). */
export interface KpiTaskStoreAfterPass {
    domain: string;
    portalId: bigint;
    groupId: number;
    bitrix: BitrixService;
    now: Date;
}

/** Как выполнять проход. */
export interface KpiTaskStorePassOptions {
    /** Ночные перечитки: лимит времени метода — ждать сброса окна (фон). */
    waitForLimit: boolean;
    /** Ожидание занятого замка; не задано — занят сразу «locked». */
    lockWait?: KpiTaskStoreLockWait;
    /** Ночь: перечитка открытых без полной загрузки или при смене группы — полная. */
    upgradeOpenToFull?: boolean;
    /** После удачного прохода, уже без замка; сбой не роняет проход. */
    afterDone?: (after: KpiTaskStoreAfterPass) => Promise<void>;
    /** Короткая дочитка на входе: свой малый предел страниц (упёрлась — «не удалась»). */
    entryPageCap?: number;
    pagePauseMs?: number;
    now?: () => Date;
}

/** Портал прохода под замком. */
interface PassTarget {
    domain: string;
    portalId: bigint;
    groupId: number;
    bitrix: BitrixService;
    timezone: ETimeZone;
}

/** Проход выполнен: что записать в строку состояния и журнал. */
interface PassFinish {
    target: PassTarget;
    kind: KpiTaskStoreJobKind;
    sync: KpiTaskSyncState | null;
    report: KpiTaskStorePassReport;
    reader: KpiTaskStoreReader;
    startedAt: Date;
    now: () => Date;
}

const { done, skipped, locked, error } = KPI_TASK_STORE_PASS_OUTCOME;

/**
 * Проход хранилища задач одного портала: `PBXService.init(domain)` на
 * вызов (инстанс — в локальной переменной, в this только PBXService),
 * группа обзвона `PortalModel.getConfiguredSalesTaskGroupId()`, замок
 * портала, строка состояния (`loading` → `ok`/`error`, текст ошибки, число
 * строк), строка журнала. Полоса и класс вызовов — у вызывающего (воркер —
 * фон, короткая дочитка — интерактив). Никогда не бросает: итог — исход.
 */
@Injectable()
export class KpiTaskStorePassService {
    private readonly logger = new Logger(KpiTaskStorePassService.name);
    private readonly passes: Record<KpiTaskStoreJobKind, KpiTaskStorePass>;

    constructor(
        private readonly pbx: PBXService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly facts: KpiTaskFactRepository,
        private readonly syncs: KpiTaskSyncRepository,
        private readonly locks: KpiTaskStoreLockService,
    ) {
        this.passes = {
            [KPI_TASK_STORE_JOB_KIND.delta]: new KpiTaskStoreDeltaPass(facts),
            [KPI_TASK_STORE_JOB_KIND.openReload]: new KpiTaskStoreOpenPass(
                facts,
            ),
            [KPI_TASK_STORE_JOB_KIND.fullReload]: new KpiTaskStoreFullPass(
                facts,
            ),
        };
    }

    async run(
        domain: string,
        requested: KpiTaskStoreJobKind,
        options: KpiTaskStorePassOptions,
    ): Promise<KpiTaskStorePassResult> {
        const now = options.now ?? (() => new Date());
        try {
            const { bitrix, PortalModel } = await this.pbx.init(domain);
            const groupId = PortalModel.getConfiguredSalesTaskGroupId();
            if (groupId === undefined) {
                const reason = 'группа задач обзвона у портала не задана';
                return passResult(domain, requested, skipped, reason, null);
            }
            const portalId = await this.portals.requirePortalId(domain);
            const lock = await this.locks.acquire(
                domain,
                requested,
                options.lockWait,
            );
            if (!lock) {
                const holder = await this.locks
                    .holder(domain)
                    .catch(() => null);
                const reason = `замок хранилища задач занят: ${describeTaskStoreLockHolder(holder, now())}`;
                return passResult(domain, requested, locked, reason, null);
            }
            const target: PassTarget = {
                domain,
                portalId,
                groupId,
                bitrix,
                timezone: PortalModel.getTimezone(),
            };
            let result: KpiTaskStorePassResult;
            try {
                result = await this.runLocked(target, requested, options, now);
            } finally {
                await this.locks.release(lock);
            }
            if (result.outcome === done && options.afterDone) {
                await this.after(target, result.kind, options.afterDone, now());
            }
            return result;
        } catch (failure) {
            return this.failed(domain, requested, failure, null);
        }
    }

    private async runLocked(
        target: PassTarget,
        requested: KpiTaskStoreJobKind,
        options: KpiTaskStorePassOptions,
        now: () => Date,
    ): Promise<KpiTaskStorePassResult> {
        const { domain, portalId, groupId } = target;
        const sync = await this.syncs.find(portalId);
        const upgrade = options.upgradeOpenToFull === true;
        const kind = resolvePassKind(requested, sync, groupId, upgrade);
        const skip = passSkipReason(kind, sync, groupId);
        if (skip) {
            return passResult(
                domain,
                kind,
                skipped,
                skip,
                sync?.deltaAt ?? null,
            );
        }
        const startedAt = now();
        try {
            await this.syncs.markLoading(portalId, startedAt);
            const reader = createPassReader(
                target.bitrix,
                target.timezone,
                kind,
                options,
            );
            const report = await this.passes[kind].run({
                ...target,
                sync,
                reader,
                startedAt,
                now,
                ...(options.entryPageCap !== undefined
                    ? { entryPageCap: options.entryPageCap }
                    : {}),
            });
            return await this.finish({
                target,
                kind,
                sync,
                report,
                reader,
                startedAt,
                now,
            });
        } catch (failure) {
            await this.syncs
                .markError(portalId, passFailureMessage(failure), now())
                .catch(() => undefined);
            return this.failed(domain, kind, failure, sync);
        }
    }

    /**
     * Итог прохода — в строку состояния (число строк, отметки или текст
     * причины; дочитка, упёршаяся в предохранитель, сбрасывает курсор) и
     * журнал.
     */
    private async finish(finish: PassFinish): Promise<KpiTaskStorePassResult> {
        const { target, kind, sync, report, now } = finish;
        const { domain, portalId } = target;
        const rowsCount = await this.facts.countRows(portalId);
        const line = passLine(domain, kind, {
            ...report,
            cursor:
                report.marks.cursorChangedAt ?? sync?.cursorChangedAt ?? null,
            requests: finish.reader.requests,
            ms: now().getTime() - finish.startedAt.getTime(),
        });
        const previousDeltaAt = sync?.deltaAt ?? null;
        if (report.failure) {
            await this.syncs.write(
                portalId,
                {
                    status: KPI_TASK_SYNC_STATUS.error,
                    error: report.failure,
                    rowsCount,
                    ...(report.cursorLost ? { cursorChangedAt: null } : {}),
                },
                now(),
            );
            this.logger.warn(`${line}; ${report.failure}`);
            return passResult(
                domain,
                kind,
                error,
                report.failure,
                previousDeltaAt,
            );
        }
        await this.syncs.write(
            portalId,
            {
                status: KPI_TASK_SYNC_STATUS.ok,
                error: null,
                rowsCount,
                ...report.marks,
            },
            now(),
        );
        this.logger.log(line);
        const deltaAt = report.marks.deltaAt ?? previousDeltaAt;
        return passResult(domain, kind, done, null, deltaAt);
    }

    private async after(
        target: PassTarget,
        kind: KpiTaskStoreJobKind,
        afterDone: (after: KpiTaskStoreAfterPass) => Promise<void>,
        now: Date,
    ): Promise<void> {
        const { domain, portalId, groupId, bitrix } = target;
        try {
            await afterDone({ domain, portalId, groupId, bitrix, now });
        } catch (failure) {
            this.logger.warn(
                `${passHead(domain, kind)}: работа после прохода не удалась — ${passFailureMessage(failure)}`,
            );
        }
    }

    /** Сбой: «тихий» — предупреждение, ночные перечитки — ошибка с тревогой. */
    private failed(
        domain: string,
        kind: KpiTaskStoreJobKind,
        failure: unknown,
        sync: KpiTaskSyncState | null,
    ): KpiTaskStorePassResult {
        const reason = passFailureMessage(failure);
        const line = `${passHead(domain, kind)}: не удалось — ${reason}`;
        if (isQuietPassFailure(failure, kind)) this.logger.warn(line);
        else this.logger.error(line, { telegram: true, domain });
        return passResult(domain, kind, error, reason, sync?.deltaAt ?? null);
    }
}
