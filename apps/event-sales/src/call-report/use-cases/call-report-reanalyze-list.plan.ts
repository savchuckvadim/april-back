/**
 * План части переразбора по списку транскрипций: строки списка по номерам
 * (портал и готовность расшифровки), записи разбора своего портала, отбор
 * без проверки серии и методики, статус прогона по ключу списка. Отчёт
 * согласия версий по списку не строится (пары не той природы — разборы
 * текущей версии переразбираются тоже).
 *
 * Без DI-декоратора и Bitrix: создаётся use-case'ом из его зависимостей.
 */
import { NotFoundException } from '@nestjs/common';
import {
    isTranscribedRow,
    type TranscriptionStoreService,
} from '@lib/call-lib';
import { CALL_TRANSCRIPTION_ID_PATTERN } from '@lib/call-lib/call-report/call-catch-up/call-retranscribe.types';
import {
    reanalysisListRunKey,
    reanalysisListStatusKey,
    uniqueTranscriptionIds,
    type AnalysisVersions,
    type ReanalysisListJobData,
} from '@lib/sales-ai-analytics';
import {
    analysisRulesTagForType,
    type AnalysisRulesInput,
} from '../analysis-rules/analysis-rules.util';
import type { CallReportReanalysisReportService } from '../services/call-report-reanalysis-report.service';
import type { ReanalysisMethodology } from './call-report-reanalyze.methodology';
import type { ReanalysisRunPlan } from './call-report-reanalyze.plan';
import {
    initialListRunStatus,
    isOwnDomain,
    selectListCandidates,
    type ReanalysisListRow,
} from './call-report-reanalyze-list.util';

export interface ReanalysisListPlanInput {
    data: ReanalysisListJobData;
    versions: AnalysisVersions;
    /** Правила разбора портала из настроек прогона. */
    analysisRules: AnalysisRulesInput;
    /** Методика портала; null — не выбрана. */
    methodology: ReanalysisMethodology | null;
    now: Date;
}

export class ReanalysisListPlanner {
    constructor(
        private readonly transcriptionStore: Pick<
            TranscriptionStoreService,
            'findPipelineById'
        >,
        private readonly reports: Pick<
            CallReportReanalysisReportService,
            'loadAnalyses' | 'loadStatusByKey'
        >,
    ) {}

    async plan(input: ReanalysisListPlanInput): Promise<ReanalysisRunPlan> {
        const { data, versions, now } = input;
        const runKey = reanalysisListRunKey(data.transcriptionIds);
        // У dryRun свой ключ записи статуса: боевой статус он не затирает.
        const statusKey = reanalysisListStatusKey(runKey, data.dryRun);
        const ids = uniqueTranscriptionIds(data.transcriptionIds);
        const rows = await this.rowsOf(ids);
        // Записи разбора читаются только у строк своего портала.
        const ownIds = ids.filter(id => {
            const row = rows.get(id);
            return row !== undefined && isOwnDomain(row, data.domain);
        });
        const selection = selectListCandidates({
            domain: data.domain,
            transcriptionIds: ids,
            rows,
            records: await this.reports.loadAnalyses(data.domain, ownIds),
            runKey,
            current: {
                prompt: versions.prompt,
                rulesTagFor: callType =>
                    analysisRulesTagForType(input.analysisRules, callType),
                methodology: input.methodology,
            },
            ...(data.callTypes === undefined
                ? {}
                : { callTypes: data.callTypes }),
        });
        const previous = await this.reports.loadStatusByKey(
            data.domain,
            statusKey,
        );
        return {
            selection,
            status: initialListRunStatus({
                data,
                runKey: statusKey,
                versions,
                selection,
                previous: previous?.status ?? null,
                now,
            }),
            statusId: previous?.id ?? null,
            agreementIds: null,
            runKey,
        };
    }

    /**
     * Строки списка по номерам — по одной (до 50, текст нужен для
     * готовности). Номер не число или строки нет — в карте его нет.
     */
    private async rowsOf(
        ids: readonly string[],
    ): Promise<Map<string, ReanalysisListRow>> {
        const rows = new Map<string, ReanalysisListRow>();
        for (const id of ids) {
            if (!CALL_TRANSCRIPTION_ID_PATTERN.test(id)) continue;
            const row = await this.findRow(id);
            if (row !== null) rows.set(id, row);
        }
        return rows;
    }

    private async findRow(id: string): Promise<ReanalysisListRow | null> {
        try {
            const row = await this.transcriptionStore.findPipelineById(id);
            return {
                id: row.id,
                domain: row.domain,
                ready: isTranscribedRow(row),
                userId: row.userId,
            };
        } catch (error) {
            if (error instanceof NotFoundException) return null;
            throw error;
        }
    }
}
