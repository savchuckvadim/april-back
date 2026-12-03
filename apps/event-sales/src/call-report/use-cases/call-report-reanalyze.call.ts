/**
 * Переразбор одного звонка (общий шаг прогона по периоду и по списку):
 * повторный фокус-разбор тем же входом, что у штатного разбора (расшифровка
 * с таймкодами, паспорт, правила разбора портала, методика и проверка
 * цитат — внутри CallFocusAnalysisService), подготовка тем же шагом, что
 * у приёма, новая запись `agent-analysis` со ссылками старой и superseded
 * старой. Битрикс не вызывается: карточки, лента и тревоги не трогаются.
 *
 * Без DI-декоратора: создаётся use-case'ом из его зависимостей.
 */
import type { Logger } from '@nestjs/common';
import { AI_RECORD_SUPERSEDED_STATUS, type AiService } from '@lib/call-lib';
import {
    REANALYSIS_PROVIDER,
    type AnalysisVersions,
} from '@lib/sales-ai-analytics';
import { prepareAgentAnalysis } from '../../agent-gate/services/agent-analysis-prepare.util';
import { evidenceOf } from '../conversation/conversation-restore.util';
import type { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import type { SpeakerLabelsSettings } from '../speaker-labels/speaker-labels-row.util';
import type { ReanalysisOneOutcome } from './call-report-reanalyze.pool';
import { buildReanalysisRecord } from './call-report-reanalyze.record';
import type { ReanalysisCandidate } from './call-report-reanalyze.util';

export class ReanalysisCallWriter {
    constructor(
        private readonly aiService: Pick<AiService, 'create' | 'update'>,
        private readonly rerunService: Pick<CallAnalysisRerunService, 'rerun'>,
        private readonly logger: Logger,
    ) {}

    /**
     * Новая запись + superseded старой; сбой — итог с текстом ошибки (пул
     * считает его). `runKey` — ключ прогона по списку для метки записи.
     */
    async reanalyze(
        candidate: ReanalysisCandidate,
        versions: AnalysisVersions,
        settings: SpeakerLabelsSettings,
        runKey: string | null = null,
    ): Promise<ReanalysisOneOutcome> {
        const model = settings.deepAnalysisModel;
        try {
            const outcome = await this.rerunService.rerun({
                transcriptionId: candidate.transcriptionId,
                source: candidate.old.user_result,
                model,
                // Настройки уже прочитаны на прогон.
                speakerLabelsSettings: settings,
            });
            if (outcome === null) {
                return { ok: false, error: 'модель не вернула разбор' };
            }
            // Разбор по разговору — длительность и сегменты всего разговора.
            const evidence = evidenceOf(outcome.row, outcome.conversation);
            const dto = prepareAgentAnalysis(
                candidate.transcriptionId,
                REANALYSIS_PROVIDER,
                outcome.dto,
                evidence.durationSec,
                this.logger,
                evidence.segments,
            );
            await this.aiService.create(
                buildReanalysisRecord({
                    row: outcome.row,
                    old: candidate.old,
                    dto,
                    versions,
                    usage: outcome.usage,
                    model,
                    conversation: outcome.conversation?.block,
                    ...(runKey === null ? {} : { runKey }),
                }),
            );
            await this.aiService.update(candidate.old.id, {
                status: AI_RECORD_SUPERSEDED_STATUS,
            });
            return { ok: true, usage: outcome.usage };
        } catch (error) {
            const message = (error as Error).message;
            this.logger.warn(
                `Переразбор ${candidate.transcriptionId} не удался: ${message}`,
            );
            return { ok: false, error: message };
        }
    }
}
