/**
 * План части переразбора по периоду (этап 1B): транскрипции окна дат
 * портала, отбор кандидатов по версиям и методике, статус части поверх
 * незаконченного прогона. План по списку — `call-report-reanalyze-list.plan.ts`;
 * исполняет оба `CallReportReanalyzeUseCase`.
 *
 * Без DI-декоратора и Bitrix: создаётся use-case'ом из его зависимостей.
 */
import type { TranscriptionStoreService } from '@lib/call-lib';
import {
    REANALYSIS_DEFAULTS,
    resolveTimeZone,
    type AnalysisVersions,
    type ReanalysisJobData,
    type ReanalysisRunStatus,
} from '@lib/sales-ai-analytics';
import type { CallReportReanalysisReportService } from '../services/call-report-reanalysis-report.service';
import type { ReanalysisMethodology } from './call-report-reanalyze.methodology';
import { initialRunStatus } from './call-report-reanalyze.status';
import {
    dayKeyInWindow,
    selectReanalysisCandidates,
    windowBounds,
    type ReanalysisSelection,
    type ReanalysisTranscriptionView,
} from './call-report-reanalyze.util';

/** План части прогона: что переразбирать и с каким статусом начинать. */
export interface ReanalysisRunPlan {
    selection: ReanalysisSelection;
    /** Статус части до первого звонка (счётчики незаконченного прогона — в нём). */
    status: ReanalysisRunStatus;
    /** id записи статуса прогона; null — записи ещё нет. */
    statusId: string | null;
    /**
     * Транскрипции для отчёта согласия версий; null — отчёт не строится
     * (прогон по списку: пары не той природы).
     */
    agreementIds: string[] | null;
    /** Ключ прогона по списку — метка новых записей; null — прогон по периоду. */
    runKey: string | null;
}

export interface ReanalysisPeriodPlanInput {
    data: ReanalysisJobData;
    versions: AnalysisVersions;
    /** Пилот из настроек портала (allowedUserIds); null — все сотрудники. */
    allowedUserIds: number[] | null;
    methodology: ReanalysisMethodology | null;
    now: Date;
}

export class ReanalysisPeriodPlanner {
    constructor(
        private readonly transcriptionStore: Pick<
            TranscriptionStoreService,
            'findDoneInPeriodLite'
        >,
        private readonly reports: Pick<
            CallReportReanalysisReportService,
            'loadAnalyses' | 'loadStatus'
        >,
    ) {}

    async plan(input: ReanalysisPeriodPlanInput): Promise<ReanalysisRunPlan> {
        const { data, versions, now } = input;
        const roster = data.userIds ?? input.allowedUserIds;
        const transcriptions = await this.transcriptionsOf(data);
        const transcriptionIds = transcriptions.map(row => row.id);
        const selection = selectReanalysisCandidates({
            transcriptions,
            records: await this.reports.loadAnalyses(
                data.domain,
                transcriptionIds,
            ),
            currentPromptVersion: versions.prompt,
            roster,
            methodology: input.methodology,
        });
        const previous = await this.reports.loadStatus(
            data.domain,
            data.from,
            data.to,
        );
        return {
            selection,
            status: initialRunStatus({
                data,
                versions,
                roster,
                selection,
                previous: previous?.status ?? null,
                now,
            }),
            statusId: previous?.id ?? null,
            agreementIds: transcriptionIds,
            runKey: null,
        };
    }

    /** Транскрипции окна по дням в поясе портала (из широкой UTC-выборки). */
    private async transcriptionsOf(
        data: ReanalysisJobData,
    ): Promise<ReanalysisTranscriptionView[]> {
        const bounds = windowBounds(data.from, data.to);
        const timeZone = resolveTimeZone(
            data.timeZone ?? REANALYSIS_DEFAULTS.timeZone,
        );
        const rows = await this.transcriptionStore.findDoneInPeriodLite(
            data.domain,
            bounds.from,
            bounds.to,
        );
        return rows.filter(row =>
            dayKeyInWindow(
                row.callStartedAt ?? row.createdAt,
                data.from,
                data.to,
                timeZone,
            ),
        );
    }
}
