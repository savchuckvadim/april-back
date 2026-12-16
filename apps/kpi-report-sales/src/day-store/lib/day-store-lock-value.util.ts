/**
 * Значение замка записи портала: вид работы, момент начала (мс) и
 * случайный токен — `topup|1765864486000|<uuid>`. Значение целиком и есть
 * токен владельца: снятие и продление сравнивают его как раньше, а соседи
 * по значению видят, кто держит замок. Старое значение (голый uuid) не
 * разбирается — держатель неизвестен.
 */
import {
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOCK_KIND_TITLES,
    type DayStoreLockKind,
} from '../constants/day-store.const';

/** Кто держит замок: вид работы и момент начала. */
export interface DayStoreLockHolder {
    kind: DayStoreLockKind;
    startedAt: Date;
}

const SEPARATOR = '|' as const;
const KINDS: ReadonlySet<string> = new Set(Object.values(DAY_STORE_LOCK_KIND));

const isLockKind = (value: string): value is DayStoreLockKind =>
    KINDS.has(value);

/** Значение замка: вид, момент начала и токен. */
export function formatLockValue(
    holder: DayStoreLockHolder,
    token: string,
): string {
    return [holder.kind, holder.startedAt.getTime(), token].join(SEPARATOR);
}

/** Держатель из значения замка; чужой формат (старый uuid) — null. */
export function parseLockValue(value: string): DayStoreLockHolder | null {
    const parts = value.split(SEPARATOR);
    if (parts.length !== 3) return null;
    const [kind, startedMs, token] = parts;
    const ms = Number(startedMs);
    if (!isLockKind(kind) || !Number.isSafeInteger(ms) || !token) return null;
    return { kind, startedAt: new Date(ms) };
}

/** Держатель словами для журнала: «загрузка истории, идёт 42 с». */
export function describeLockHolder(
    holder: DayStoreLockHolder,
    now: Date,
): string {
    const seconds = Math.max(
        0,
        Math.round((now.getTime() - holder.startedAt.getTime()) / 1000),
    );
    return `${DAY_STORE_LOCK_KIND_TITLES[holder.kind]}, идёт ${seconds} с`;
}
