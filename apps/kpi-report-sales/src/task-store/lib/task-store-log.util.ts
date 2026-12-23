/**
 * Строки журнала хранилища задач (чистые функции): одна строка на проход —
 * `[task-store] <домен> <проход>: прочитано N, записано U, удалено D,
 * курсор <iso>, запросов K, за M мс`.
 */
import {
    KPI_TASK_STORE_LOG_TAG,
    type KpiTaskStoreJobKind,
} from '@lib/kpi-task-store';
import { KPI_TASK_STORE_KIND_TITLES } from '../constants/task-store.const';

/** Числа прохода для строки журнала. */
export interface KpiTaskStorePassLineInput {
    read: number;
    written: number;
    deleted: number;
    cursor: Date | null;
    requests: number;
    ms: number;
}

/** Начало строки: метка, портал, проход. */
export const passHead = (domain: string, kind: KpiTaskStoreJobKind): string =>
    `${KPI_TASK_STORE_LOG_TAG} ${domain} ${KPI_TASK_STORE_KIND_TITLES[kind]}`;

export function passLine(
    domain: string,
    kind: KpiTaskStoreJobKind,
    input: KpiTaskStorePassLineInput,
): string {
    return (
        `${passHead(domain, kind)}: прочитано ${input.read}, записано ${input.written}, ` +
        `удалено ${input.deleted}, курсор ${input.cursor ? input.cursor.toISOString() : '—'}, ` +
        `запросов ${input.requests}, за ${input.ms} мс`
    );
}
