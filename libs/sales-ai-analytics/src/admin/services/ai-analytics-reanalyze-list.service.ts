/**
 * Переразбор по списку транскрипций из админки (режим «по списку» у
 * переразбора истории, 03.12.2026): постановка той же джобы
 * `CALL_REPORT_REANALYZE` с явным списком (воркер — `apps/event-sales`,
 * тот же пул и та же запись результата) и чтение статуса прогона по ключу
 * списка. Отбор в воркере — ровно эти транскрипции с активным разбором,
 * без проверки серии промпта и методики; отчёт согласия версий у списка
 * не строится.
 *
 * `QueueDispatcherService` приходит опционально: без очереди (спеки,
 * сборки без Redis) ручка честно отвечает «не подключено».
 */
import { Injectable, Optional } from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import {
    CALL_REPORT_REANALYSIS_RUN_TYPE,
    isReanalysisRunStatusLike,
    REANALYSIS_DEFAULTS,
    REANALYSIS_JOB_OPTIONS,
    reanalyzeJobId,
    type ReanalysisRunStatus,
} from '../../contracts/reanalysis.types';
import {
    REANALYSIS_LIST_LIMITS,
    reanalysisListRunKey,
    reanalysisListStatusKey,
    uniqueTranscriptionIds,
    type ReanalysisListJobData,
} from '../../contracts/reanalysis-list.types';
import {
    reanalysisCallTypeItems,
    reanalysisCallTypeMap,
    type ReanalysisListCallType,
} from '../../contracts/reanalysis-call-type.types';
import { AI_ANALYTICS_SNAPSHOT_STATUS } from '../../contracts/snapshot-kinds.const';
import { AiAnalyticsAdminSnapshotStore } from '../ai-analytics-admin-snapshot.store';
import { REANALYZE_MESSAGES } from './ai-analytics-reanalyze.service';

/** Вход запуска переразбора по списку. */
export interface ReanalyzeListRunInput {
    domain: string;
    transcriptionIds: string[];
    quota?: number;
    dryRun?: boolean;
    requestedBy?: string;
    /** Типы звонков, заданные вручную для номеров списка. */
    callTypes?: ReanalysisListCallType[];
}

/** Ответ ручки `POST admin/ai-analytics/reanalyze-calls`. */
export interface ReanalyzeListRunResult {
    domain: string;
    /** Ключ статуса прогона (у dryRun — с `:dry`): по нему читается статус. */
    runKey: string;
    /** Номера списка без ведущих нулей и повторов, в порядке запроса. */
    transcriptionIds: string[];
    dryRun: boolean;
    dispatched: boolean;
    jobId: string | null;
    reason: string | null;
    quota: number;
    /** Типы звонков, заданные вручную и принятые к работе; нет — пусто. */
    callTypes: ReanalysisListCallType[];
}

/** Ответ ручки `GET admin/ai-analytics/reanalyze-calls-status`. */
export interface ReanalyzeListStatusResult {
    domain: string;
    runKey: string;
    /** Статус прогона по списку; null — прогона не было. */
    run: ReanalysisRunStatus | null;
    runRecordId: string | null;
    runAvailable: boolean;
    hint: string;
}

export const REANALYZE_LIST_MESSAGES = {
    badList:
        `Список транскрипций пуст или длиннее ${REANALYSIS_LIST_LIMITS.max} ` +
        'номеров: переразбор не поставлен.',
    badCallTypes:
        'В callTypes номер не из списка transcriptionIds: переразбор не ' +
        'поставлен.',
    hint:
        'Порядок: dryRun (свой статус с ключом …:dry) → запуск → ждать ' +
        'finished: true. Страница звонка показывает новый разбор сразу; ' +
        'пропуски и неполные разборы — в skippedBy и lastError. Повтор ' +
        'запуска с тем же списком пропускает звонки, уже переразобранные с ' +
        'теми же версиями промпта, правил и методики; неполные переразберёт. ' +
        'Недели и месяцы витрины пересобираются backfill с forceRefresh за ' +
        'месяцы этих звонков и cache/reset. Карточки в Битриксе не меняются. ' +
        'Ошибся классификатор — задайте тип в callTypes (номер и код): звонок ' +
        'переразберётся по заданию этого типа, тип сохранится в разборе.',
} as const;

@Injectable()
export class AiAnalyticsReanalyzeListService {
    constructor(
        private readonly store: AiAnalyticsAdminSnapshotStore,
        @Optional() private readonly dispatcher?: QueueDispatcherService,
    ) {}

    /** Постановка джобы части 1; без очереди или с негодным списком — отказ. */
    async run(input: ReanalyzeListRunInput): Promise<ReanalyzeListRunResult> {
        const transcriptionIds = uniqueTranscriptionIds(input.transcriptionIds);
        const quota = input.quota ?? REANALYSIS_DEFAULTS.quota;
        const dryRun = input.dryRun === true;
        const callTypes = reanalysisCallTypeMap(input.callTypes ?? []);
        const base = {
            domain: input.domain,
            // У dryRun свой ключ статуса — боевой статус он не затирает.
            runKey: reanalysisListStatusKey(
                reanalysisListRunKey(transcriptionIds),
                dryRun,
            ),
            transcriptionIds,
            dryRun,
            quota,
            callTypes: reanalysisCallTypeItems(callTypes),
        };
        const refuse = (reason: string): ReanalyzeListRunResult => ({
            ...base,
            dispatched: false,
            jobId: null,
            reason,
        });
        if (
            transcriptionIds.length < REANALYSIS_LIST_LIMITS.min ||
            transcriptionIds.length > REANALYSIS_LIST_LIMITS.max
        ) {
            return refuse(REANALYZE_LIST_MESSAGES.badList);
        }
        if (Object.keys(callTypes).some(id => !transcriptionIds.includes(id))) {
            return refuse(REANALYZE_LIST_MESSAGES.badCallTypes);
        }
        if (this.dispatcher === undefined) {
            return refuse(REANALYZE_MESSAGES.runNotWired);
        }
        const payload: ReanalysisListJobData = {
            domain: input.domain,
            transcriptionIds,
            quota,
            dryRun,
            part: 1,
            ...(input.requestedBy === undefined
                ? {}
                : { requestedBy: input.requestedBy }),
            ...(base.callTypes.length === 0 ? {} : { callTypes }),
        };
        const jobId = reanalyzeJobId(payload);
        const job = await this.dispatcher.dispatch<ReanalysisListJobData>(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_REANALYZE,
            payload,
            jobId,
            REANALYSIS_JOB_OPTIONS,
        );
        return {
            ...base,
            dispatched: true,
            jobId: String(job.id ?? jobId),
            reason: null,
        };
    }

    /** Статус прогона по ключу списка: активная запись статуса этого ключа. */
    async status(
        domain: string,
        runKey: string,
    ): Promise<ReanalyzeListStatusResult> {
        const records = await this.store.readRaw(domain, [
            CALL_REPORT_REANALYSIS_RUN_TYPE,
        ]);
        const record = records.find(
            item =>
                item.periodKey === runKey &&
                item.status !== AI_ANALYTICS_SNAPSHOT_STATUS.superseded &&
                isReanalysisRunStatusLike(item.userResult),
        );
        return {
            domain,
            runKey,
            run: record ? (record.userResult as ReanalysisRunStatus) : null,
            runRecordId: record?.id ?? null,
            runAvailable: this.dispatcher !== undefined,
            hint: REANALYZE_LIST_MESSAGES.hint,
        };
    }
}
