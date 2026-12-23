/**
 * Какой проход и когда (чистые функции, время — параметром): ночью —
 * полная перечитка или перечитка открытых, днём — пора ли дочитка, можно
 * ли дочитывать вообще.
 */
import {
    KPI_TASK_STORE_JOB_KIND,
    KPI_TASK_SYNC_STATUS,
    type KpiTaskStoreJobKind,
    type KpiTaskSyncState,
} from '@lib/kpi-task-store';
import {
    KPI_TASK_STORE_DELTA_OVERFLOW_ERROR,
    KPI_TASK_STORE_FULL_MAX_AGE_MS,
    KPI_TASK_STORE_FULL_WEEKDAY,
    KPI_TASK_STORE_TICK_SLACK_MS,
} from '../constants/task-store.const';

const MINUTE_MS = 60 * 1000;

/** Последняя дочитка упёрлась в предохранитель (курсор отстал). */
export const isDeltaOverflowed = (sync: KpiTaskSyncState | null): boolean =>
    sync?.status === KPI_TASK_SYNC_STATUS.error &&
    (sync.error ?? '').startsWith(KPI_TASK_STORE_DELTA_OVERFLOW_ERROR);

/**
 * Ночной проход: полная — если полной загрузки нет, ночь на воскресенье,
 * полная старше 7 суток или дочитка упёрлась в предохранитель (курсор
 * отстал — перечитка открытых его не двигает); иначе перечитка открытых.
 * Смену группы видит воркер (`resolvePassKind`).
 */
export function nightlyPassKind(
    sync: KpiTaskSyncState | null,
    weekday: number,
    now: Date,
): KpiTaskStoreJobKind {
    const fullAt = sync?.fullLoadedAt;
    if (
        !fullAt ||
        weekday === KPI_TASK_STORE_FULL_WEEKDAY ||
        now.getTime() - fullAt.getTime() > KPI_TASK_STORE_FULL_MAX_AGE_MS ||
        isDeltaOverflowed(sync)
    ) {
        return KPI_TASK_STORE_JOB_KIND.fullReload;
    }
    return KPI_TASK_STORE_JOB_KIND.openReload;
}

/** Хранилище нельзя дочитывать — нужна полная: её не было или сменилась группа. */
export const needsFullReload = (
    sync: KpiTaskSyncState | null,
    groupId: number,
): boolean => !sync?.fullLoadedAt || sync.groupId !== groupId;

/**
 * Проход, который выполнит воркер: ночная перечитка открытых становится
 * полной, если полной загрузки нет или сменилась группа обзвона (кнопка
 * «открытые» в админке — как есть).
 */
export function resolvePassKind(
    requested: KpiTaskStoreJobKind,
    sync: KpiTaskSyncState | null,
    groupId: number,
    upgradeOpenToFull: boolean,
): KpiTaskStoreJobKind {
    return upgradeOpenToFull &&
        requested === KPI_TASK_STORE_JOB_KIND.openReload &&
        needsFullReload(sync, groupId)
        ? KPI_TASK_STORE_JOB_KIND.fullReload
        : requested;
}

/** Почему проход не нужен; нужен — null. Дочитка — только поверх полной той же группы. */
export function passSkipReason(
    kind: KpiTaskStoreJobKind,
    sync: KpiTaskSyncState | null,
    groupId: number,
): string | null {
    if (kind !== KPI_TASK_STORE_JOB_KIND.delta) return null;
    if (!sync?.fullLoadedAt) {
        return 'полной загрузки ещё не было — дочитка не делается (первая загрузка — ночью)';
    }
    if (sync.groupId !== groupId) {
        return `сменилась группа обзвона (${sync.groupId ?? '—'} → ${groupId}) — дочитка не делается до полной перечитки`;
    }
    return null;
}

/**
 * Пора ли дочитка по расписанию: есть полная загрузка и с последней
 * попытки (любой проход пишет updated_at в начале и в конце; удачная
 * дочитка — delta_at) прошёл интервал портала. Упавший проход тоже
 * попытка — портал не долбят каждую минуту.
 */
export function isDeltaDue(
    sync: KpiTaskSyncState | null,
    intervalMin: number,
    now: Date,
): boolean {
    if (!sync?.fullLoadedAt) return false;
    const last = Math.max(
        sync.deltaAt?.getTime() ?? 0,
        sync.updatedAt?.getTime() ?? 0,
    );
    return (
        now.getTime() - last >=
        intervalMin * MINUTE_MS - KPI_TASK_STORE_TICK_SLACK_MS
    );
}

/** Слот дочитки по расписанию для jobId: минута тика (UTC). */
export const minuteSlot = (now: Date): string => now.toISOString().slice(0, 16);
