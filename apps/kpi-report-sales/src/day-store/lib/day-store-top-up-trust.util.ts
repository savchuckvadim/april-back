/**
 * Можно ли верить хранилищу после дочитки — одно правило для отчёта
 * (`DayStoreReadinessGate`) и записи в Google-таблицу
 * (`KpiSheetReadinessService`), ревью 21.12 (rows#0):
 *  - ok, full-load — верим;
 *  - error, locked, partial (порции кончились — часть записей не дочитана),
 *    deferred (лимит Битрикса — ничего не прочитано), unavailable — нет;
 *  - busy — замок записи занят долгой работой: не сейчас;
 *  - throttled — попытка была меньше 5 минут назад, но, возможно, НЕУДАЧНАЯ
 *    (троттлинг считает и строку неудач): верим, только если сегодня была
 *    удачная дочитка и последняя попытка не неудачна.
 */
import {
    KPI_DAY_SYNC_SOURCE,
    type KpiDaySyncRepository,
    type KpiDaySyncSource,
} from '@lib/kpi-day-store';
import {
    lastAttemptFailed,
    type DayStoreTopUpAttempts,
} from '../report-source/day-store-top-up-plan.util';
import { DAY_STORE_CALLS_READY_GRACE_MS } from '../constants/day-store.const';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreSyncOutcome,
} from './day-store-sync.types';

/** Что дочитывали: записи «ОП KPI» или телефонию. */
export const DAY_STORE_TOP_UP_KIND = {
    events: KPI_DAY_SYNC_SOURCE.events,
    calls: KPI_DAY_SYNC_SOURCE.calls,
} as const;
export type DayStoreTopUpKind =
    (typeof DAY_STORE_TOP_UP_KIND)[keyof typeof DAY_STORE_TOP_UP_KIND];

/** Строки состояния источника: курсор дочитки, её неудачи, запас готовности. */
export const DAY_STORE_TOP_UP_SOURCES: Record<
    DayStoreTopUpKind,
    { cursor: KpiDaySyncSource; error: KpiDaySyncSource; graceMs: number }
> = {
    events: {
        cursor: KPI_DAY_SYNC_SOURCE.topup,
        error: KPI_DAY_SYNC_SOURCE.topupError,
        graceMs: 0,
    },
    calls: {
        cursor: KPI_DAY_SYNC_SOURCE.callsTopup,
        error: KPI_DAY_SYNC_SOURCE.callsTopupError,
        graceMs: DAY_STORE_CALLS_READY_GRACE_MS,
    },
};

/** Исходы дочитки, после которых данным нельзя верить. */
export const DAY_STORE_TOP_UP_FAILED_OUTCOMES: ReadonlySet<DayStoreSyncOutcome> =
    new Set<DayStoreSyncOutcome>([
        DAY_STORE_SYNC_OUTCOME.error,
        DAY_STORE_SYNC_OUTCOME.locked,
        DAY_STORE_SYNC_OUTCOME.partial,
        DAY_STORE_SYNC_OUTCOME.deferred,
        DAY_STORE_SYNC_OUTCOME.unavailable,
    ]);

/** Вывод по исходу дочитки. */
export const DAY_STORE_TOP_UP_VERDICT = {
    trusted: 'trusted',
    failed: 'failed',
    busy: 'busy',
    /** throttled: решить по попыткам за сегодня (`throttledTopUpTrusted`). */
    recheck: 'recheck',
} as const;
export type DayStoreTopUpVerdict =
    (typeof DAY_STORE_TOP_UP_VERDICT)[keyof typeof DAY_STORE_TOP_UP_VERDICT];

export function topUpVerdict(
    outcome: DayStoreSyncOutcome,
): DayStoreTopUpVerdict {
    if (outcome === DAY_STORE_SYNC_OUTCOME.busy) {
        return DAY_STORE_TOP_UP_VERDICT.busy;
    }
    if (DAY_STORE_TOP_UP_FAILED_OUTCOMES.has(outcome)) {
        return DAY_STORE_TOP_UP_VERDICT.failed;
    }
    return outcome === DAY_STORE_SYNC_OUTCOME.throttled
        ? DAY_STORE_TOP_UP_VERDICT.recheck
        : DAY_STORE_TOP_UP_VERDICT.trusted;
}

/** throttled: сегодня была удачная дочитка, и последняя попытка не неудачна. */
export const throttledTopUpTrusted = (
    attempts: DayStoreTopUpAttempts,
): boolean => attempts.success !== null && !lastAttemptFailed(attempts);

/** Моменты последней удачной и неудачной дочитки источника за сегодня. */
export async function readTopUpAttempts(
    syncs: Pick<KpiDaySyncRepository, 'findDay'>,
    portalId: bigint,
    today: string,
    kind: DayStoreTopUpKind,
): Promise<DayStoreTopUpAttempts> {
    const sources = DAY_STORE_TOP_UP_SOURCES[kind];
    const success = await syncs.findDay(portalId, today, sources.cursor);
    const failure = await syncs.findDay(portalId, today, sources.error);
    return {
        success: success?.attemptedAt ?? null,
        failure: failure?.attemptedAt ?? null,
    };
}
