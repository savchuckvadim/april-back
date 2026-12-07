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
import { callReportCallTypeTitle } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-smart.type';
import {
    REANALYSIS_PROVIDER,
    type AnalysisVersions,
} from '@lib/sales-ai-analytics';
import { prepareAgentAnalysis } from '../../agent-gate/services/agent-analysis-prepare.util';
import { evidenceOf } from '../conversation/conversation-restore.util';
import type { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import { callTypeOfAnalysis } from '../services/call-analysis-rerun.util';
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
     * считает его). `runKey` — ключ прогона по списку для метки записи; у
     * списка неполный итог (часть проходов не собралась) — сбой: новая
     * запись без меток догона ушла бы ночному догону, а он переписывает
     * карточку в Битриксе. Старая запись остаётся активной, повтор того же
     * списка переразберёт звонок. У периода — как раньше.
     */
    async reanalyze(
        candidate: ReanalysisCandidate,
        versions: AnalysisVersions,
        settings: SpeakerLabelsSettings,
        runKey: string | null = null,
    ): Promise<ReanalysisOneOutcome> {
        const model = settings.deepAnalysisModel;
        const callType = candidate.callType ?? null;
        if (callType !== null) this.logAssignedType(candidate, runKey);
        try {
            const outcome = await this.rerunService.rerun({
                transcriptionId: candidate.transcriptionId,
                source: candidate.old.user_result,
                ...(callType === null ? {} : { callType }),
                model,
                // Настройки уже прочитаны на прогон.
                speakerLabelsSettings: settings,
            });
            if (outcome === null) {
                return { ok: false, error: 'модель не вернула разбор' };
            }
            const incomplete = outcome.dto.incompleteParts ?? [];
            if (runKey !== null && incomplete.length > 0) {
                this.logger.warn(
                    `Переразбор ${candidate.transcriptionId} (${runKey}) неполный: ${incomplete.join(', ')} — запись не создана`,
                );
                return {
                    ok: false,
                    error:
                        `разбор неполный (не собрались: ${incomplete.join(', ')}) — ` +
                        'прежний разбор оставлен, повтор списка переразберёт звонок',
                };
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
                    manualCallType: callType,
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

    /** Строка журнала: тип звонка задан вручную — какой и какой был. */
    private logAssignedType(
        candidate: ReanalysisCandidate,
        runKey: string | null,
    ): void {
        const title = (code: string | null): string =>
            callReportCallTypeTitle(code) ?? 'не определён';
        this.logger.log(
            `Переразбор ${candidate.transcriptionId} (${runKey ?? 'период'}): ` +
                `тип звонка задан вручную — «${title(candidate.callType ?? null)}», ` +
                `был «${title(callTypeOfAnalysis(candidate.old.user_result))}»`,
        );
    }
}
