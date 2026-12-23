/**
 * Значение замка хранилища задач: вид прохода, момент начала (мс) и
 * случайный токен — `delta|1766480000000|<uuid>`. Значение целиком — токен
 * владельца (снятие и продление сравнивают его), соседи по нему видят, кто
 * держит замок. Чистые функции.
 */
import {
    KPI_TASK_STORE_JOB_KINDS,
    type KpiTaskStoreJobKind,
} from '@lib/kpi-task-store';
import { KPI_TASK_STORE_KIND_TITLES } from '../constants/task-store.const';

/** Кто держит замок: вид прохода и момент начала. */
export interface KpiTaskStoreLockHolder {
    kind: KpiTaskStoreJobKind;
    startedAt: Date;
}

const SEPARATOR = '|' as const;

const isKind = (value: string): value is KpiTaskStoreJobKind =>
    (KPI_TASK_STORE_JOB_KINDS as readonly string[]).includes(value);

export function formatTaskStoreLockValue(
    holder: KpiTaskStoreLockHolder,
    token: string,
): string {
    return [holder.kind, holder.startedAt.getTime(), token].join(SEPARATOR);
}

/** Держатель из значения; чужой формат — null. */
export function parseTaskStoreLockValue(
    value: string,
): KpiTaskStoreLockHolder | null {
    const [kind, startedMs, token, ...rest] = value.split(SEPARATOR);
    const ms = Number(startedMs);
    if (rest.length || !kind || !isKind(kind) || !Number.isSafeInteger(ms)) {
        return null;
    }
    return token ? { kind, startedAt: new Date(ms) } : null;
}

/** Держатель словами: «полная перечитка, идёт 42 с». */
export function describeTaskStoreLockHolder(
    holder: KpiTaskStoreLockHolder | null,
    now: Date,
): string {
    if (!holder) return 'другой проход';
    const seconds = Math.max(
        0,
        Math.round((now.getTime() - holder.startedAt.getTime()) / 1000),
    );
    return `${KPI_TASK_STORE_KIND_TITLES[holder.kind]}, идёт ${seconds} с`;
}
