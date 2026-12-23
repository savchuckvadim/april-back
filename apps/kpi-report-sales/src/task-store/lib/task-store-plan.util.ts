/**
 * Какой проход и когда (чистые функции, время — параметром): ночью —
 * полная перечитка или перечитка открытых, днём — пора ли дочитка, можно
 * ли дочитывать вообще.
 */
import {
    KPI_TASK_STORE_JOB_KIND,
    type KpiTaskStoreJobKind,
    type KpiTaskSyncState,
} from '@lib/kpi-task-store';
import {
    KPI_TASK_STORE_FULL_MAX_AGE_MS,
    KPI_TASK_STORE_FULL_WEEKDAY,
    KPI_TASK_STORE_TICK_SLACK_MS,
} from '../constants/task-store.const';

const MINUTE_MS = 60 * 1000;

/**
 * Курсор дочитки отстал: полная загрузка есть, а курсора нет — его
 * сбросила дочитка по расписанию, упёршаяся в предохранитель страниц
 * (полная перечитка курсор всегда ставит). Метка живёт в самой строке
 * состояния, а не в тексте последней ошибки: её не стирают ни следующий
 * сбой, ни перечитка открытых — только удачная полная перечитка.
 */
export const isDeltaCursorLost = (sync: KpiTaskSyncState | null): boolean =>
    !!sync?.fullLoadedAt && !sync.cursorChangedAt;

/**
 * Ночной проход: полная — если полной загрузки нет, ночь на воскресенье,
 * полная старше 7 суток или курсор дочитки отстал (перечитка открытых его
 * не двигает); иначе перечитка открытых. Смену группы видит воркер
 * (`resolvePassKind`).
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
        isDeltaCursorLost(sync)
    ) {
        return KPI_TASK_STORE_JOB_KIND.fullReload;
    }
    return KPI_TASK_STORE_JOB_KIND.openReload;
}

/**
 * Хранилище нельзя дочитывать — нужна полная: её не было, сменилась группа
 * или курсор дочитки отстал.
 */
export const needsFullReload = (
    sync: KpiTaskSyncState | null,
    groupId: number,
): boolean =>
    !sync?.fullLoadedAt || sync.groupId !== groupId || isDeltaCursorLost(sync);

/**
 * Проход, который выполнит воркер: ночная перечитка открытых становится
 * полной, если полной загрузки нет, сменилась группа обзвона или курсор
 * дочитки отстал (кнопка «открытые» в админке — как есть).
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

/**
 * Почему проход не нужен; нужен — null. Дочитка — только поверх полной той
 * же группы и с живым курсором (отстал — повтор снова упёрся бы в те же
 * страницы: ни по расписанию, ни на входе её не делаем до полной).
 */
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
    if (isDeltaCursorLost(sync)) {
        return 'дочитка упёрлась в предохранитель страниц, курсор сброшен — дочитка не делается до полной перечитки';
    }
    return null;
}

/**
 * Пора ли дочитка по расписанию: есть полная загрузка, курсор не отстал и
 * с прошлой дочитки ПО РАСПИСАНИЮ (метка в Redis: удачная, упавшая или
 * пропущенная — всё попытка, портал не долбят каждую минуту) прошёл
 * интервал портала. Дочитки на входе метку не трогают — не отодвигают
 * дочитку по расписанию и прогрев истории после неё. Метки нет (первый
 * тик, Redis очищен) — пора.
 */
export function isDeltaDue(
    sync: KpiTaskSyncState | null,
    intervalMin: number,
    now: Date,
    lastScheduledAt: Date | null,
): boolean {
    if (!sync?.fullLoadedAt || isDeltaCursorLost(sync)) return false;
    if (!lastScheduledAt) return true;
    return (
        now.getTime() - lastScheduledAt.getTime() >=
        intervalMin * MINUTE_MS - KPI_TASK_STORE_TICK_SLACK_MS
    );
}

/** Слот дочитки по расписанию для jobId: минута тика (UTC). */
export const minuteSlot = (now: Date): string => now.toISOString().slice(0, 16);
