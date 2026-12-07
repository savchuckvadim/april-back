/**
 * Переразбор по списку транскрипций (режим «по списку» у переразбора
 * истории, 03.12.2026): та же джоба `CALL_REPORT_REANALYZE`, тот же пул и та
 * же запись результата, но кандидаты — ровно заданные транскрипции домена,
 * без проверки серии промпта и свежести методики.
 *
 * Прогон по списку опознаётся ключом `list:<хэш>` по множеству номеров
 * (порядок, повторы и ведущие нули не важны): им ключуется запись статуса
 * (у dryRun — свой ключ `…:dry`, боевой статус он не затирает), им же
 * помечается каждая новая запись разбора — повтор запуска с тем же списком
 * пропускает такие звонки, пока у них те же версии промпта, правил разбора
 * и методики. Чистые типы и функции без DI.
 */
import { createHash } from 'node:crypto';
import type { ReanalysisCallTypeMap } from './reanalysis-call-type.types';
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

/** Окончание ключа записи статуса у dryRun по списку. */
export const REANALYSIS_LIST_DRY_SUFFIX = ':dry';

/** Формат ключа прогона по списку: `list:` и 12 знаков hex. */
export const REANALYSIS_LIST_RUN_KEY_PATTERN = new RegExp(
    `^${REANALYSIS_LIST_RUN_PREFIX}[0-9a-f]{${RUN_KEY_HASH_LENGTH}}$`,
);

/** Формат ключа статуса по списку: ключ прогона, у dryRun — с `:dry`. */
export const REANALYSIS_LIST_STATUS_KEY_PATTERN = new RegExp(
    `^${REANALYSIS_LIST_RUN_PREFIX}[0-9a-f]{${RUN_KEY_HASH_LENGTH}}(${REANALYSIS_LIST_DRY_SUFFIX})?$`,
);

/**
 * Поле `user_result` новой записи `agent-analysis`, сделанной прогоном по
 * списку: ключ прогона. По нему повтор запуска пропускает уже
 * переразобранные звонки (пока версии те же), а отчёт согласия версий
 * периода берёт для пары предшественника такой записи.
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
    /**
     * Типы звонков, заданные вручную: номер транскрипции → код. Звонок
     * переразбирается по заданию этого типа, код пишется в запись разбора
     * (`manualCallType`). Ключ прогона от поля не зависит; продолжения несут
     * его как есть. Нет — типы из записей разбора.
     */
    callTypes?: ReanalysisCallTypeMap;
}

/** Нагрузка джобы CALL_REPORT_REANALYZE в любом режиме. */
export type ReanalysisQueueJobData = ReanalysisJobData | ReanalysisListJobData;

/** Джоба по списку транскрипций; иначе — по периоду. */
export function isReanalysisListJob(
    data: ReanalysisQueueJobData,
): data is ReanalysisListJobData {
    return 'transcriptionIds' in data;
}

/**
 * Номер транскрипции без ведущих нулей: `0071869` и `71869` — одна строка
 * (в базе номер — целое). Не цифры — как есть (их отсекает проверка формата).
 */
export function normalizeTranscriptionId(id: string): string {
    return /^\d+$/.test(id) ? id.replace(/^0+(?=\d)/, '') : id;
}

/** Номера без ведущих нулей и без повторов, в порядке первого появления. */
export function uniqueTranscriptionIds(ids: readonly string[]): string[] {
    return [...new Set(ids.map(normalizeTranscriptionId))];
}

/** Ключ записи статуса прогона по списку: у dryRun — свой, с `:dry`. */
export function reanalysisListStatusKey(
    runKey: string,
    dryRun: boolean | undefined,
): string {
    return dryRun === true ? `${runKey}${REANALYSIS_LIST_DRY_SUFFIX}` : runKey;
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
