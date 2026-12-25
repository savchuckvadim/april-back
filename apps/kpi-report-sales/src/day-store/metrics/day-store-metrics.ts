import { BoundedLabel } from '@lib/metrics/labels/bounded-label';
import { capPortalCombination } from '@lib/metrics/labels/portal-label';
import {
    getOrCreateCounter,
    getOrCreateHistogram,
    quietly,
} from '@lib/metrics/registry/metric-registry.util';
import { KPI_PHASE_BUCKETS, kpiPortals } from '../../shared/metrics';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
    type DayStoreSyncOutcome,
} from '../lib/day-store-sync.types';
import type { DayStoreTopUpKind } from '../lib/day-store-top-up-trust.util';
import {
    DAY_STORE_GATE_COMBINATIONS_MAX,
    DAY_STORE_METRIC,
    DAY_STORE_TOP_UP_BUCKETS,
    DAY_STORE_TOP_UP_COMBINATIONS_MAX,
    DAY_STORE_TOP_UP_OUTCOME,
    gateDecisionOf,
    type DayStoreGateReason,
    type DayStoreTopUpOutcome,
    type DayStoreTopUpTrigger,
} from './day-store-metrics.const';

/**
 * Метрики ворот хранилища и дочитки записей. Только наблюдение, все записи —
 * через `quietly`: сбой метрики не меняет решения и не роняет отчёт. Портал
 * сюда доходит настоящий (расчёт уже открыл его, режим хранилища — `on`).
 */
const gateTotal = getOrCreateCounter({
    name: DAY_STORE_METRIC.gateTotal,
    help: 'Решения ворот хранилища: откуда взят отчёт и почему',
    labelNames: ['domain', 'kind', 'decision', 'reason'],
});
const gateSeconds = getOrCreateHistogram({
    name: DAY_STORE_METRIC.gateSeconds,
    help: 'Сколько отчёт стоял в воротах хранилища до решения, секунды',
    labelNames: ['kind', 'decision'],
    buckets: KPI_PHASE_BUCKETS,
});
const topUpSeconds = getOrCreateHistogram({
    name: DAY_STORE_METRIC.topUpSeconds,
    help: 'Дочитка записей из Битрикса в хранилище, секунды',
    labelNames: ['domain', 'trigger', 'outcome'],
    buckets: DAY_STORE_TOP_UP_BUCKETS,
});

const gateCombinations = new BoundedLabel(DAY_STORE_GATE_COMBINATIONS_MAX);
const topUpCombinations = new BoundedLabel(DAY_STORE_TOP_UP_COMBINATIONS_MAX);

/** Ворота решили; `waitedMs` нет — отчёт в них не стоял («Пересчитать»). */
export const observeDayStoreGate = (
    domain: string,
    kind: DayStoreTopUpKind,
    reason: DayStoreGateReason,
    waitedMs?: number,
): void =>
    quietly(() => {
        const decision = gateDecisionOf(reason);
        const portal = capPortalCombination(
            gateCombinations,
            kpiPortals.admit(domain),
            kind,
            reason,
        );
        gateTotal.inc({ domain: portal, kind, decision, reason });
        if (waitedMs !== undefined) {
            gateSeconds.observe({ kind, decision }, waitedMs / 1000);
        }
    });

const { ok, error, partial } = DAY_STORE_TOP_UP_OUTCOME;

/** Итог для метрики; null — Битрикс не читали (недавно пробовали, занято). */
const OUTCOME_OF: Record<DayStoreSyncOutcome, DayStoreTopUpOutcome | null> = {
    [DAY_STORE_SYNC_OUTCOME.ok]: ok,
    [DAY_STORE_SYNC_OUTCOME.fullLoad]: ok,
    [DAY_STORE_SYNC_OUTCOME.partial]: partial,
    [DAY_STORE_SYNC_OUTCOME.error]: error,
    [DAY_STORE_SYNC_OUTCOME.locked]: error,
    [DAY_STORE_SYNC_OUTCOME.deferred]: error,
    [DAY_STORE_SYNC_OUTCOME.unavailable]: error,
    [DAY_STORE_SYNC_OUTCOME.throttled]: null,
    [DAY_STORE_SYNC_OUTCOME.busy]: null,
    [DAY_STORE_SYNC_OUTCOME.skippedClosed]: null,
    [DAY_STORE_SYNC_OUTCOME.future]: null,
};

const observeTopUp = (
    domain: string,
    trigger: DayStoreTopUpTrigger,
    result: DayStoreDayResult | null,
    ms: number,
): void =>
    quietly(() => {
        // Нет результата — дочитка упала исключением.
        const outcome = result ? OUTCOME_OF[result.outcome] : error;
        if (!outcome) return;
        const portal = capPortalCombination(
            topUpCombinations,
            kpiPortals.admit(domain),
            trigger,
            outcome,
        );
        topUpSeconds.observe({ domain: portal, trigger, outcome }, ms / 1000);
    });

/** Выполнить дочитку записей с замером; исключение летит дальше. */
export async function timedTopUp(
    domain: string,
    trigger: DayStoreTopUpTrigger,
    topUp: () => Promise<DayStoreDayResult>,
): Promise<DayStoreDayResult> {
    const startedAt = Date.now();
    const observe = (result: DayStoreDayResult | null): void =>
        observeTopUp(domain, trigger, result, Date.now() - startedAt);
    try {
        const result = await topUp();
        observe(result);
        return result;
    } catch (failure) {
        observe(null);
        throw failure;
    }
}
