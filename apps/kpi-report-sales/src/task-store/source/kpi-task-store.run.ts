import type { Logger } from '@nestjs/common';
import type { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import {
    isKpiTaskStoreSchemaMissing,
    KPI_TASK_STORE_LOG_TAG,
    KPI_TASK_STORE_SCHEMA_MISSING_MESSAGE,
    type KpiTaskFactRepository,
    type KpiTaskStoreSettings,
    type KpiTaskStoreSettingsReader,
    type KpiTaskSyncRepository,
    type KpiTaskSyncState,
} from '@lib/kpi-task-store';
import {
    REPORT_TASK_STORE_MODE,
    type ReportTaskStoreMode,
} from '@lib/portal-lib/store/app-settings';
import type { KpiTaskStoreEntryDeltaService } from '../services/task-store-entry-delta.service';
import {
    formatTaskStoreCheckLine,
    formatTaskStoreNoCheckLine,
} from './task-store-check.util';
import {
    isStoreStale,
    isStoreUsable,
    latestOf,
    storeAgeText,
    storeFreshAt,
    storeReadinessProblem,
} from './task-store-readiness.util';
import { taskStoreReads } from './task-store-reads.util';
import {
    KPI_TASK_STORE_REFRESH,
    KPI_TASK_STORE_VALUE_SOURCE,
    type KpiTaskStoreConsumer,
} from './task-store-source.const';
import type {
    KpiTaskStoreBeforeRefresh,
    KpiTaskStoreCompute,
    KpiTaskStoreReads,
    KpiTaskStoreRunPort,
    KpiTaskStoreSourced,
    KpiTaskStoreTarget,
} from './task-store-source.types';

/** Что нужно счёту: настройки, портал, строка загрузки, строки, дочитка. */
export interface KpiTaskStoreRunDeps {
    settings: Pick<KpiTaskStoreSettingsReader, 'forDomain'>;
    portals: Pick<KpiDayStorePortalResolver, 'requirePortalId'>;
    syncs: Pick<KpiTaskSyncRepository, 'find'>;
    facts: Pick<KpiTaskFactRepository, 'findInRanges' | 'countByResponsible'>;
    entry: Pick<KpiTaskStoreEntryDeltaService, 'refresh'>;
    logger: Pick<Logger, 'log' | 'warn'>;
}

/** Решение «откуда считать» на весь счёт. */
type KpiTaskStoreAccess =
    | { kind: 'off' }
    | { kind: 'bitrix'; reason: string }
    | {
          kind: 'store';
          mode: ReportTaskStoreMode;
          portalId: bigint;
          freshAt: Date | null;
      };

/** Портал и его строка загрузки задач. */
interface KpiTaskStoreState {
    portalId: bigint;
    sync: KpiTaskSyncState | null;
}

const messageOf = (error: unknown): string => {
    if (isKpiTaskStoreSchemaMissing(error)) {
        return KPI_TASK_STORE_SCHEMA_MISSING_MESSAGE;
    }
    return error instanceof Error ? error.message : String(error);
};

const { bitrix: FROM_BITRIX, store: FROM_STORE } = KPI_TASK_STORE_VALUE_SOURCE;

/**
 * Счёт потребителя хранилища задач (отчёт, дайджест, лист): одно решение
 * «можно ли брать базу» на весь счёт (общее у его частей), затем каждая
 * часть — из базы (`on`), из Битрикса со сверкой (`shadow`) или прежним
 * путём (`off`, база не готова, база не прочиталась — с причиной в журнале).
 * Режим `off` — к таблицам задач ни одного обращения. Решение никогда не
 * бросает; ошибки Битрикса прежнего пути — как раньше. НЕ Injectable:
 * создаётся `KpiTaskStoreSource.begin` на счёт.
 */
export class KpiTaskStoreRun implements KpiTaskStoreRunPort {
    private decision: Promise<KpiTaskStoreAccess> | null = null;
    private settingsRead: Promise<KpiTaskStoreSettings | null> | null = null;
    private stateRead: Promise<KpiTaskStoreState> | null = null;
    private readonly now: Date;

    constructor(
        private readonly deps: KpiTaskStoreRunDeps,
        private readonly target: KpiTaskStoreTarget,
    ) {
        this.now = target.now ?? new Date();
    }

    async compute<T>(
        consumer: KpiTaskStoreConsumer,
        spec: KpiTaskStoreCompute<T>,
    ): Promise<KpiTaskStoreSourced<T>> {
        const access = await this.access();
        if (access.kind === 'off') {
            return { value: await spec.bitrix(), source: FROM_BITRIX };
        }
        if (access.kind === 'bitrix') {
            this.fallback(consumer, access.reason);
            return {
                value: await spec.bitrix(),
                source: FROM_BITRIX,
            };
        }
        const reads = this.readsOf(access.portalId);
        if (access.mode === REPORT_TASK_STORE_MODE.on) {
            try {
                return { value: await spec.store(reads), source: FROM_STORE };
            } catch (error) {
                this.fallback(
                    consumer,
                    `база задач не прочиталась — ${messageOf(error)}`,
                );
                return {
                    value: await spec.bitrix(),
                    source: FROM_BITRIX,
                };
            }
        }
        return this.shadow(consumer, spec, reads, access.freshAt);
    }

    async servesFromStore(): Promise<boolean> {
        // Режим не `on` — ответ сразу, без готовности базы и дочитки на
        // входе (у `shadow` она нужна только сверке).
        const settings = await this.settings();
        if (settings?.mode !== REPORT_TASK_STORE_MODE.on) return false;
        const access = await this.access();
        return (
            access.kind === 'store' && access.mode === REPORT_TASK_STORE_MODE.on
        );
    }

    async beforeRefresh<T>(
        store: KpiTaskStoreCompute<T>['store'],
    ): Promise<KpiTaskStoreBeforeRefresh<T> | null> {
        const settings = await this.settings();
        if (settings?.mode !== REPORT_TASK_STORE_MODE.on) return null;
        const { groupId } = this.target;
        try {
            const { portalId, sync } = await this.state();
            if (!sync || storeReadinessProblem(sync, groupId, this.now)) {
                return null;
            }
            const asOf = storeFreshAt(sync);
            if (!asOf || !isStoreStale(asOf, this.now)) return null;
            return { value: await store(this.readsOf(portalId)), asOf };
        } catch {
            // Причину назовёт итог: `compute` прочитает ту же базу и напишет.
            return null;
        }
    }

    /** Сверка: база — сразу после дочитки, потом Битрикс; отдаём Битрикс. */
    private async shadow<T>(
        consumer: KpiTaskStoreConsumer,
        spec: KpiTaskStoreCompute<T>,
        reads: KpiTaskStoreReads,
        freshAt: Date | null,
    ): Promise<KpiTaskStoreSourced<T>> {
        const stored = await spec.store(reads).then(
            value => ({ ok: true as const, value }),
            (error: unknown) => ({ ok: false as const, error }),
        );
        const value = await spec.bitrix();
        const { domain } = this.target;
        if (!stored.ok) {
            this.deps.logger.warn(
                `${KPI_TASK_STORE_LOG_TAG} ${domain} ${consumer}: сверки нет — база задач не прочиталась: ${messageOf(stored.error)}`,
            );
        } else if (spec.check) {
            const head = { domain, consumer, period: spec.period };
            const check = spec.check(value, stored.value);
            this.deps.logger.log(
                'unchecked' in check
                    ? formatTaskStoreNoCheckLine(head, check)
                    : formatTaskStoreCheckLine(
                          head,
                          check,
                          storeAgeText(freshAt, this.now),
                      ),
            );
        }
        return { value, source: FROM_BITRIX };
    }

    private access(): Promise<KpiTaskStoreAccess> {
        this.decision ??= this.decide();
        return this.decision;
    }

    /** Настройки портала — одно чтение на счёт; сбой чтения — null (как `off`). */
    private settings(): Promise<KpiTaskStoreSettings | null> {
        this.settingsRead ??= this.deps.settings
            .forDomain(this.target.domain)
            .catch(() => null);
        return this.settingsRead;
    }

    /** Строка загрузки портала — одно чтение на счёт. */
    private state(): Promise<KpiTaskStoreState> {
        this.stateRead ??= (async () => {
            const { domain } = this.target;
            const portalId = await this.deps.portals.requirePortalId(domain);
            return { portalId, sync: await this.deps.syncs.find(portalId) };
        })();
        return this.stateRead;
    }

    private async decide(): Promise<KpiTaskStoreAccess> {
        const { domain } = this.target;
        const settings = await this.settings();
        if (!settings || settings.mode === REPORT_TASK_STORE_MODE.off) {
            return { kind: 'off' };
        }
        const { mode, refreshIntervalMin } = settings;
        try {
            const { portalId, sync } = await this.state();
            const problem = storeReadinessProblem(
                sync,
                this.target.groupId,
                this.now,
            );
            if (problem || !sync) {
                return { kind: 'bitrix', reason: problem ?? '' };
            }
            const ready = (freshAt: Date | null): KpiTaskStoreAccess => ({
                kind: 'store',
                mode,
                portalId,
                freshAt,
            });
            const freshAt = storeFreshAt(sync);
            const { refresh } = this.target;
            if (refresh === KPI_TASK_STORE_REFRESH.none) {
                return isStoreUsable(freshAt, refreshIntervalMin, this.now)
                    ? ready(freshAt)
                    : {
                          kind: 'bitrix',
                          reason: `${storeAgeText(freshAt, this.now)} — старше предела`,
                      };
            }
            if (
                refresh === KPI_TASK_STORE_REFRESH.auto &&
                !isStoreStale(freshAt, this.now)
            ) {
                return ready(freshAt);
            }
            const entry = await this.deps.entry.refresh(domain);
            if (entry.ok) return ready(entry.deltaAt ?? this.now);
            const known = latestOf(entry.deltaAt, freshAt);
            const age = storeAgeText(known, this.now);
            if (isStoreUsable(known, refreshIntervalMin, this.now)) {
                this.deps.logger.warn(
                    `${KPI_TASK_STORE_LOG_TAG} ${domain}: дочитка задач на входе не удалась (${entry.reason ?? '—'}) — берём ${age}`,
                );
                return ready(known);
            }
            return {
                kind: 'bitrix',
                reason: `дочитка задач на входе не удалась (${entry.reason ?? '—'}), ${age} — старше предела`,
            };
        } catch (error) {
            return {
                kind: 'bitrix',
                reason: `база задач недоступна — ${messageOf(error)}`,
            };
        }
    }

    private readsOf(portalId: bigint): KpiTaskStoreReads {
        return taskStoreReads(this.deps.facts, portalId, this.target.groupId);
    }

    private fallback(consumer: KpiTaskStoreConsumer, reason: string): void {
        this.deps.logger.warn(
            `${KPI_TASK_STORE_LOG_TAG} ${this.target.domain} ${consumer}: считаем из Битрикса — ${reason}`,
        );
    }
}
