import { Injectable, Optional } from '@nestjs/common';
import {
    renderTranscriptWithTimecodes,
    TranscriptionStoreService,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { StructuredLlmGateway } from '@lib/llm-gateway';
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
import {
    buildFactsCatchupUserContent,
    FACTS_CATCHUP_PROMPT,
    FACTS_CATCHUP_SCHEMA,
    FACTS_CATCHUP_SCHEMA_NAME,
    parseFactsCatchupResult,
    type FactsCatchupResult,
} from '../contracts/call-report-facts-catchup.contract';
import { LongCallInputService } from '../long-call/long-call-input.service';
import {
    preparedRowOf,
    type SpeakerLabelsSettings,
} from '../speaker-labels/speaker-labels-row.util';
import { SpeakerLabelsService } from '../speaker-labels/speaker-labels.service';
import { callTypeOfAnalysis } from './call-analysis-rerun.service';
import { sumCompletionUsage } from './call-analysis-usage.util';
import { CallContextBuilderService } from './call-context-builder.service';
import { passportWithoutConversationRecords } from './call-context-history-conversation.util';

export interface CallFactsCatchupInput {
    transcriptionId: string;
    /** user_result имеющегося разбора — тип звонка и контекст для модели. */
    source: Record<string, unknown>;
    /** Модель портала (deepAnalysisModel); null — по умолчанию шлюза. */
    model: string | null;
    /**
     * Настройки портала, уже прочитанные вызывающим на свой прогон: разметка
     * их не читает. Не заданы или разметка выключена — без подписей.
     */
    speakerLabelsSettings?: SpeakerLabelsSettings;
}

export interface CallFactsCatchupOutcome {
    row: TranscriptionPipelineView;
    facts: FactsCatchupResult;
    /** Колонки расхода ais (tokens_count / price); без учёта — пусто. */
    usage: AnalysisUsageColumns;
    model: string | null;
    provider: string;
}

/**
 * Один короткий вызов модели за фактами v3.1 по сохранённой расшифровке
 * (этап B4): та же расшифровка с таймкодами и тот же паспорт звонка, что у
 * штатного разбора, но единственный проход только по схеме фактов.
 *
 * `@Injectable` без bitrix-состояния.
 */
@Injectable()
export class CallFactsCatchupService {
    constructor(
        private readonly transcriptionStore: TranscriptionStoreService,
        private readonly llm: StructuredLlmGateway,
        private readonly contextBuilder: CallContextBuilderService,
        private readonly llmPrice: LlmPriceResolverService,
        private readonly longCall: LongCallInputService,
        @Optional()
        private readonly conversationSource?: ConversationSourceService,
        @Optional() private readonly speakerLabels?: SpeakerLabelsService,
    ) {}

    /**
     * null — пустая расшифровка или ответ модели не той формы. Ошибки
     * хранилища и шлюза пробрасываются — вызывающий считает их сбоем.
     */
    async run(
        input: CallFactsCatchupInput,
    ): Promise<CallFactsCatchupOutcome | null> {
        // Подписи говорящих — только сохранённые (ночной догон с лимитом в
        // рублях и звонках модель на разметку не тратит), и только если
        // разметка включена на портале: выключена — без подписей.
        const prepare = async (item: TranscriptionPipelineView) =>
            (
                await preparedRowOf(
                    this.speakerLabels,
                    item,
                    'stored',
                    input.speakerLabelsSettings,
                )
            ).row;
        const row = await prepare(
            await this.transcriptionStore.findPipelineById(
                input.transcriptionId,
            ),
        );
        // Разбор по разговору из нескольких записей — склейка по сохранённому
        // составу (без модели), иначе одна запись, как раньше.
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
        // Длинный разговор — текст «целиком» вместо расшифровки; null —
        // как раньше.
        const longInput = await this.longCall.prepare(domain, transcript, {
            model: input.model ?? undefined,
        });
        const response = await this.llm.structuredCompletionWithUsage(
            FACTS_CATCHUP_PROMPT,
            buildFactsCatchupUserContent(
                longInput?.texts.whole ?? transcript,
                callTypeOfAnalysis(input.source),
                input.source,
                await this.passportBlock(row, conversation),
            ),
            FACTS_CATCHUP_SCHEMA_NAME,
            FACTS_CATCHUP_SCHEMA,
            domain,
            input.model === null ? undefined : { model: input.model },
        );
        const facts = parseFactsCatchupResult(response.result);
        if (facts === null) return null;
        const usage = analysisUsageColumns(
            sumCompletionUsage([response, ...(longInput?.completions ?? [])]),
            await this.llmPrice.resolvePricing(domain),
        );
        return {
            row,
            facts,
            usage,
            model: response.model,
            provider: response.provider,
        };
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
