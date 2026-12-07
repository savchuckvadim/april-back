/**
 * Повторный фокус-разбор уже разобранного звонка — общий шаг test-retest
 * (CallReportRetestUseCase) и переразбора истории
 * (CallReportReanalyzeUseCase): вход тот же, что у штатного конвейера —
 * расшифровка с таймкодами (П6), паспорт звонка тем же построителем, тип
 * звонка из старой записи (ручной тип, иначе приор классификатора, как
 * видел его конвейер) либо заданный вызывающим и модель портала. Расход
 * модели считается в колонки ais по цене портала. Вход и чистые помощники —
 * `call-analysis-rerun.util.ts` (реэкспорт ниже — для прежних импортов).
 *
 * В Битрикс не пишет и записей ais не создаёт — это делает вызывающий
 * use-case (разные типы записей и правила замещения).
 * `@Injectable` без bitrix-состояния.
 */
import { Injectable, Optional } from '@nestjs/common';
import {
    hasSpeakerLabels,
    renderTranscriptWithTimecodes,
    TranscriptionStoreService,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    analysisUsageColumns,
    type AnalysisUsageColumns,
} from '../../agent-gate/services/agent-analysis-usage.util';
import { LlmPriceResolverService } from '../../agent-gate/services/llm-price-resolver.service';
import {
    restoreConversation,
    type RestoredConversation,
} from '../conversation/conversation-restore.util';
import { ConversationSourceService } from '../conversation/conversation-source.service';
import { addCompletionsUsage } from '../conversation/conversation-usage.util';
import { preparedRowOf } from '../speaker-labels/speaker-labels-row.util';
import { SpeakerLabelsService } from '../speaker-labels/speaker-labels.service';
import {
    callTypeOfAnalysis,
    rerunLabelsMode,
    storedPassesLabelled,
    type CallAnalysisRerunInput,
} from './call-analysis-rerun.util';
import { CallContextBuilderService } from './call-context-builder.service';
import { passportWithoutConversationRecords } from './call-context-history-conversation.util';
import { CallFocusAnalysisService } from './call-focus-analysis.service';

export {
    callTypeOfAnalysis,
    rerunLabelsMode,
    storedPassesLabelled,
    type CallAnalysisRerunInput,
} from './call-analysis-rerun.util';

export interface CallAnalysisRerunOutcome {
    row: TranscriptionPipelineView;
    /** Сырой ответ фокус-разбора (без нормализации приёма). */
    dto: AgentCallAnalysisDto;
    /** Колонки расхода ais (tokens_count / price); без учёта — пусто. */
    usage: AnalysisUsageColumns;
    /**
     * Разбор шёл по разговору из нескольких записей (в разборе-источнике есть
     * состав `conversation`): состав и источник — склеенный текст, сегменты и
     * длительность всего разговора. Вызывающие передают их в сверку цитат
     * (prepareAgentAnalysis), переписывание карточки и новую запись разбора.
     * Одиночная запись — null, всё как раньше.
     */
    conversation: RestoredConversation | null;
    /** У расшифровки, которую видела модель в этом прогоне, есть подписи говорящих. */
    speakerLabels?: boolean;
    /**
     * Сохранённые проходы не подошли по подписям (шли с подписями, а прогон
     * без них, или наоборот) — разбор шёл целиком заново. Вызывающий
     * заменяет сохранённые проходы итогом прогона независимо от их числа,
     * иначе каждый догон снова отбрасывал бы те же проходы.
     */
    storedDropped?: boolean;
}

@Injectable()
export class CallAnalysisRerunService {
    constructor(
        private readonly transcriptionStore: TranscriptionStoreService,
        private readonly focusAnalysis: CallFocusAnalysisService,
        private readonly contextBuilder: CallContextBuilderService,
        private readonly llmPrice: LlmPriceResolverService,
        @Optional()
        private readonly conversationSource?: ConversationSourceService,
        @Optional() private readonly speakerLabels?: SpeakerLabelsService,
    ) {}

    /**
     * Повтор разбора; null — пустая расшифровка или модель не ответила.
     * Ошибки хранилища/модели пробрасываются — вызывающий решает, как
     * считать сбой.
     */
    async rerun(
        input: CallAnalysisRerunInput,
    ): Promise<CallAnalysisRerunOutcome | null> {
        // Подписи говорящих по режиму и настройке портала: звонок, разобранный
        // до включения разметки, размечается при первом повторном разборе;
        // у разговора — каждая его запись. Ответы разметки — в расход.
        const mode = rerunLabelsMode(input);
        const labelling: StructuredLlmResponse[] = [];
        const prepare = async (item: TranscriptionPipelineView) => {
            const prepared = await preparedRowOf(
                this.speakerLabels,
                item,
                mode,
                input.speakerLabelsSettings,
            );
            labelling.push(...prepared.completions);
            return prepared.row;
        };
        const row = await prepare(
            await this.transcriptionStore.findPipelineById(
                input.transcriptionId,
            ),
        );
        // Разбор по разговору из нескольких записей: текст — склейка по
        // сохранённому составу (без модели), иначе — одна запись, как раньше.
        const conversation = await restoreConversation(
            this.conversationSource,
            row,
            input.source,
            this.speakerLabels ? { prepareRow: prepare } : undefined,
        );
        const transcript =
            conversation?.source.transcript ??
            (renderTranscriptWithTimecodes(row.segments ?? []) ||
                (row.text ?? ''));
        if (!transcript.trim()) return null;
        const domain = row.domain as string;
        // Реплики, из которых собран текст для модели (у разговора —
        // склеенные): по ним сверяются сохранённые проходы и проверяются
        // вердикты методики (verify).
        const rendered = conversation
            ? conversation.source.segments
            : row.segments;
        const withSegments = (rendered?.length ?? 0) > 0;
        const stored = this.usableStored(input, hasSpeakerLabels(rendered));
        // Без модели портала, сохранённых проходов и реплик опции не передаются.
        const hasOptions =
            input.model !== null ||
            stored !== undefined ||
            input.quoteEvidence !== undefined ||
            input.longParts === true ||
            withSegments;
        const raw = await this.focusAnalysis.run(
            domain,
            transcript,
            input.callType ?? callTypeOfAnalysis(input.source),
            await this.passportBlock(row, conversation),
            hasOptions
                ? {
                      ...(input.model === null ? {} : { model: input.model }),
                      ...(stored ? { stored } : {}),
                      ...(input.quoteEvidence === undefined
                          ? {}
                          : { quoteEvidence: input.quoteEvidence }),
                      ...(input.longParts
                          ? { longParts: 'force' as const }
                          : {}),
                      ...(withSegments ? { segments: rendered } : {}),
                  }
                : undefined,
        );
        if (raw === null) return null;
        const dto =
            labelling.length > 0
                ? { ...raw, usage: addCompletionsUsage(raw.usage, labelling) }
                : raw;
        const usage = dto.usage
            ? analysisUsageColumns(
                  dto.usage,
                  await this.llmPrice.resolvePricing(domain),
              )
            : {};

        return {
            row,
            dto,
            usage,
            conversation,
            ...(this.speakerLabels
                ? { speakerLabels: hasSpeakerLabels(rendered) }
                : {}),
            ...(input.stored && !stored ? { storedDropped: true } : {}),
        };
    }

    /**
     * Сохранённые проходы, которые можно взять в этот прогон: шли по
     * расшифровке с подписями ровно тогда, когда и этот прогон видит подписи.
     * Не совпало (например, разметку выключили после неполного разбора с
     * подписями) — проходы не смешиваются, разбор делается целиком заново.
     * Разметка не подключена — как раньше.
     */
    private usableStored(
        input: CallAnalysisRerunInput,
        renderedLabelled: boolean,
    ): CallAnalysisRerunInput['stored'] {
        if (!input.stored || !this.speakerLabels) return input.stored;

        return storedPassesLabelled(input) === renderedLabelled
            ? input.stored
            : undefined;
    }

    /**
     * Паспорт звонка тем же построителем, что у штатного разбора; сбой — без
     * паспорта. У разговора из нескольких записей — без записей своего
     * разговора в истории прошлых звонков.
     */
    private async passportBlock(
        row: TranscriptionPipelineView,
        conversation: RestoredConversation | null,
    ): Promise<string | undefined> {
        try {
            const passport = passportWithoutConversationRecords(
                await this.contextBuilder.build(row),
                conversation?.source.conversation,
            );

            return this.contextBuilder.renderForPrompt(passport) || undefined;
        } catch {
            return undefined;
        }
    }
}
