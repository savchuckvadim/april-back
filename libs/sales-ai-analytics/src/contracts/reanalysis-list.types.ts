/**
 * Переразбор по списку транскрипций (режим «по списку» у переразбора
 * истории, 03.12.2026): та же джоба `CALL_REPORT_REANALYZE`, тот же пул и та
 * же запись результата, но кандидаты — ровно заданные транскрипции домена,
 * без проверки серии промпта и свежести методики.
 *
 * Прогон по списку опознаётся ключом `list:<хэш>` по множеству номеров
 * (порядок и повторы не важны): им ключуется запись статуса, им же
 * помечается каждая новая запись разбора — повтор запуска с тем же списком
 * такие звонки пропускает. Чистые типы и функции без DI.
 */
import { createHash } from 'node:crypto';
import type {
    ReanalysisJobData,
    ReanalysisRunStatus,
} from './reanalysis.types';

/** Границы списка одного запуска. */
export const REANALYSIS_LIST_LIMITS = { min: 1, max: 50 } as const;

/** Начало ключа прогона по списку. */
export const REANALYSIS_LIST_RUN_PREFIX = 'list:';

/** Длина хэша в ключе прогона, знаков hex. */
const RUN_KEY_HASH_LENGTH = 12;

/** Формат ключа прогона по списку: `list:` и 12 знаков hex. */
export const REANALYSIS_LIST_RUN_KEY_PATTERN = new RegExp(
    `^${REANALYSIS_LIST_RUN_PREFIX}[0-9a-f]{${RUN_KEY_HASH_LENGTH}}$`,
);

/**
 * Поле `user_result` новой записи `agent-analysis`, сделанной прогоном по
 * списку: ключ прогона. По нему повтор запуска пропускает уже
 * переразобранные звонки, а отчёт согласия версий периода не берёт такие
 * пары.
 */
export const REANALYSIS_LIST_RUN_FIELD = 'reanalysisRun';

/**
 * Payload джобы CALL_REPORT_REANALYZE по списку (ручка reanalyze-calls,
 * продолжения — та же нагрузка с part + 1).
 */
export interface ReanalysisListJobData {
    domain: string;
    /** Номера транскрипций без повторов, в порядке запроса. */
    transcriptionIds: string[];
    /** Квота звонков на часть; нет — REANALYSIS_DEFAULTS.quota. */
    quota?: number;
    /** Без вызовов модели: кандидаты и оценка стоимости. */
    dryRun?: boolean;
    requestedBy?: string;
    /** Номер части цепочки продолжений, с 1. */
    part?: number;
}

/** Нагрузка джобы CALL_REPORT_REANALYZE в любом режиме. */
export type ReanalysisQueueJobData = ReanalysisJobData | ReanalysisListJobData;

/** Джоба по списку транскрипций; иначе — по периоду. */
export function isReanalysisListJob(
    data: ReanalysisQueueJobData,
): data is ReanalysisListJobData {
    return 'transcriptionIds' in data;
}

/** Номера без повторов, в порядке первого появления. */
export function uniqueTranscriptionIds(ids: readonly string[]): string[] {
    return [...new Set(ids)];
}

/**
 * Ключ прогона по списку: короткий sha-256 по отсортированному множеству
 * номеров — тот же список в другом порядке или с повторами даёт тот же
 * прогон.
 */
export function reanalysisListRunKey(ids: readonly string[]): string {
    const canonical = uniqueTranscriptionIds(ids).sort().join(',');
    const hash = createHash('sha256')
        .update(canonical, 'utf8')
        .digest('hex')
        .slice(0, RUN_KEY_HASH_LENGTH);
    return `${REANALYSIS_LIST_RUN_PREFIX}${hash}`;
}

/** Статус — прогона по списку (панель запуска показывает только периоды). */
export function isReanalysisListRun(
    status: Pick<ReanalysisRunStatus, 'runKey'>,
): boolean {
    return (
        typeof status.runKey === 'string' &&
        status.runKey.startsWith(REANALYSIS_LIST_RUN_PREFIX)
    );
}
