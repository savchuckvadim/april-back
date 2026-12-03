/**
 * Чистые помощники переразбора по списку транскрипций: отбор кандидатов
 * (ровно заданные транскрипции домена, без проверки серии промпта и
 * методики) и статус части прогона по списку. Общие шаги с периодом —
 * `call-report-reanalyze.util.ts`.
 *
 * Без DI, Bitrix и `new Date()`.
 */
import { pickActiveAnalysis } from '@lib/call-lib';
import { sameAnalysisRulesTag } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import {
    REANALYSIS_LIST_RUN_FIELD,
    REANALYSIS_LIST_SKIP_REASONS,
    uniqueTranscriptionIds,
    type AnalysisVersions,
    type ReanalysisListJobData,
    type ReanalysisListSkipReason,
    type ReanalysisRunStatus,
} from '@lib/sales-ai-analytics';
import { callTypeOfAnalysis } from '../services/call-analysis-rerun.service';
import {
    recordMethodologyTag,
    type ReanalysisMethodology,
} from './call-report-reanalyze.methodology';
import { recordRulesTagOf } from './call-report-retest-rules.util';
import { promptVersionOf } from './call-report-retest.util';
import { initialRunStatus } from './call-report-reanalyze.status';
import {
    analysisByTranscription,
    reanalysisCandidateOf,
    type ReanalysisCandidate,
    type ReanalysisRecordView,
    type ReanalysisSelection,
} from './call-report-reanalyze.util';

/** Транскрипция списка в объёме отбора; нет строки — номер не найден. */
export interface ReanalysisListRow {
    id: string;
    domain: string | null;
    /** Расшифровка готова: строка done с непустым текстом (isTranscribedRow). */
    ready: boolean;
    userId: string | null;
}

/** Нули по причинам отбора списка. */
export function emptyListSkipCounts(): Record<
    ReanalysisListSkipReason,
    number
> {
    return Object.fromEntries(
        REANALYSIS_LIST_SKIP_REASONS.map(reason => [reason, 0]),
    ) as Record<ReanalysisListSkipReason, number>;
}

/** Ключ прогона, которым помечена запись разбора; нет — null. */
export function listRunMarkOf(userResult: unknown): string | null {
    if (typeof userResult !== 'object' || userResult === null) return null;
    const value = (userResult as Record<string, unknown>)[
        REANALYSIS_LIST_RUN_FIELD
    ];
    return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * Почему строку списка не переразбирать по самой транскрипции; null —
 * транскрипция годится (своего портала, расшифровка готова).
 */
function rowSkipOf(
    row: ReanalysisListRow | undefined,
    domain: string,
): ReanalysisListSkipReason | null {
    if (row === undefined) return 'noTranscription';
    if (!isOwnDomain(row, domain)) return 'foreignDomain';
    return row.ready ? null : 'noTranscription';
}

/** Строка портала (домен без учёта регистра). */
export function isOwnDomain(
    row: Pick<ReanalysisListRow, 'domain'>,
    domain: string,
): boolean {
    return (row.domain ?? '').toLowerCase() === domain.toLowerCase();
}

/** Версии, с которыми звонок разобрался бы сейчас. */
export interface ReanalysisListCurrentVersions {
    prompt: string;
    /** Метка правил разбора портала для типа задания; правил нет — null. */
    rulesTagFor: (callType: string | null) => string | null;
    /** Методика портала; null — не выбрана. */
    methodology: ReanalysisMethodology | null;
}

/**
 * Запись сделана с теми же версиями, что дал бы переразбор сейчас: промпт,
 * правила разбора портала и методика — для типа задания звонка (приор
 * классификатора, как у повторного прогона).
 */
export function hasCurrentVersions(
    userResult: unknown,
    current: ReanalysisListCurrentVersions,
): boolean {
    const taskType = callTypeOfAnalysis(userResult);
    const methodologyTag = current.methodology?.appliesTo(taskType)
        ? current.methodology.tag
        : null;
    return (
        promptVersionOf(userResult) === current.prompt &&
        sameAnalysisRulesTag(
            recordRulesTagOf(userResult),
            current.rulesTagFor(taskType),
        ) &&
        recordMethodologyTag(userResult) === methodologyTag
    );
}

/**
 * Кандидаты по списку: каждая транскрипция списка (повторы — один раз)
 * своего портала с готовой расшифровкой и активным разбором. Серия
 * промпта и методика не проверяются — переразбираются все. Пропуски:
 * чужой портал, нет транскрипции или расшифровки, нет разбора, нет
 * активной записи, активная запись уже сделана этим прогоном (`runKey`) с
 * теми же версиями, что сейчас (сменились промпт, правила или методика —
 * звонок переразбирается снова).
 */
export function selectListCandidates(input: {
    domain: string;
    transcriptionIds: readonly string[];
    rows: ReadonlyMap<string, ReanalysisListRow>;
    records: readonly ReanalysisRecordView[];
    runKey: string;
    current: ReanalysisListCurrentVersions;
}): ReanalysisSelection {
    const grouped = analysisByTranscription(input.records);
    const skippedBy = emptyListSkipCounts();
    const candidates: ReanalysisCandidate[] = [];
    for (const id of uniqueTranscriptionIds(input.transcriptionIds)) {
        const row = input.rows.get(id);
        const rowSkip = rowSkipOf(row, input.domain);
        if (rowSkip !== null || row === undefined) {
            skippedBy[rowSkip ?? 'noTranscription'] += 1;
            continue;
        }
        const own = grouped.get(id) ?? [];
        if (own.length === 0) {
            skippedBy.noAnalysis += 1;
            continue;
        }
        const old = pickActiveAnalysis(own);
        if (old === null) {
            skippedBy.noActive += 1;
            continue;
        }
        if (
            listRunMarkOf(old.user_result) === input.runKey &&
            hasCurrentVersions(old.user_result, input.current)
        ) {
            skippedBy.doneInRun += 1;
            continue;
        }
        candidates.push(reanalysisCandidateOf(row, old));
    }
    return { candidates, skippedBy, methodologyOnly: 0 };
}

/**
 * Статус части прогона по списку. Прогон один на список: повтор запуска
 * продолжает прежние счётчики и после окончания прогона и при смене версии
 * промпта — сделанное не теряется, а уже переразобранные с теми же
 * версиями звонки отбор пропускает (doneInRun). dryRun, как и у периода,
 * считает с нуля и сам ничего не продолжает; его статус — под своим ключом
 * (`runKey` — ключ записи статуса). Период дат у списка пустой, сотрудники
 * — все.
 */
export function initialListRunStatus(input: {
    data: ReanalysisListJobData;
    runKey: string;
    versions: AnalysisVersions;
    selection: ReanalysisSelection;
    previous: ReanalysisRunStatus | null;
    now: Date;
}): ReanalysisRunStatus {
    const { data, previous, versions } = input;
    const carried =
        data.dryRun !== true && previous !== null && !previous.dryRun
            ? { ...previous, finished: false, promptVersion: versions.prompt }
            : null;
    const status = initialRunStatus({
        data: {
            domain: data.domain,
            from: '',
            to: '',
            ...(data.dryRun === undefined ? {} : { dryRun: data.dryRun }),
            ...(data.part === undefined ? {} : { part: data.part }),
        },
        versions,
        roster: null,
        selection: input.selection,
        previous: carried,
        now: input.now,
    });
    return {
        ...status,
        runKey: input.runKey,
        transcriptionIds: uniqueTranscriptionIds(data.transcriptionIds),
    };
}
