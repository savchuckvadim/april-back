import type { Logger } from '@nestjs/common';
import {
    renderTranscriptWithTimecodes,
    type TranscriptionPipelineView,
    type TranscriptionStoreService,
} from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';
import type { AnalysisEvidenceSource } from '../../agent-gate/services/agent-analysis-intake.types';
import { durationSecOf } from '../../agent-gate/services/agent-analysis-prepare.util';
import type { ConversationResolution } from '../conversation/conversation-source.types';
import { preparedConversationOf } from './speaker-labels-conversation.util';
import type { SpeakerLabeller } from './speaker-labels-row.util';

/**
 * Вход глубокого разбора автоконвейера с подписями говорящих. Зовётся после
 * классификации и гейтов (нерелевантный, короче порога типа, глубокий разбор
 * выключен), до первого прохода разбора: разметка оплачивается только у
 * звонков, которые действительно разбираются. Подписи сохраняются в строку
 * (режим persist); настройка выключена — расшифровка без подписей.
 *
 * Разметка не подключена — всё как раньше: та же расшифровка, приём
 * перечитывает строку сам.
 */

/** Что получает глубокий разбор. */
export interface DeepAnalysisInput {
    /** Разговор из нескольких записей (склейка с подписями); одиночная запись — null. */
    conversation: ConversationResolution | null;
    /** Расшифровка для модели. */
    transcript: string;
    /**
     * Сегменты, которые видела модель, и длительность — для приёма одиночной
     * записи (сверка цитат и метка разметки по тому же, что видела модель);
     * null — приём перечитает строку (разметка не подключена или разговор).
     */
    evidence: AnalysisEvidenceSource | null;
    /** Ответы модели разметки одиночной записи (у разговора — внутри него). */
    completions: StructuredLlmResponse[];
}

/** Расшифровка одиночной записи для модели: с метками времени, без сегментов — текст. */
const transcriptOf = (row: TranscriptionPipelineView): string =>
    renderTranscriptWithTimecodes(row.segments ?? []) || (row.text ?? '');

export async function deepAnalysisInputOf(
    labeller: SpeakerLabeller | undefined,
    store: Pick<TranscriptionStoreService, 'findPipelineById'>,
    logger: Pick<Logger, 'warn'>,
    row: TranscriptionPipelineView,
    conversation: ConversationResolution | null,
    domain: string,
): Promise<DeepAnalysisInput> {
    if (!labeller) {
        return {
            conversation,
            transcript: conversation?.source.transcript ?? transcriptOf(row),
            evidence: null,
            completions: [],
        };
    }
    const prepare = (item: TranscriptionPipelineView) =>
        labeller.prepareRow(item, domain, 'persist');
    if (conversation) {
        const prepared = await preparedConversationOf(
            conversation,
            id => store.findPipelineById(id),
            prepare,
        ).catch((error: Error) => {
            logger.warn(
                `Разметка говорящих разговора (${domain}, запись ${row.id}) не выполнена — разбор без подписей: ${error.message}`,
            );
            return conversation;
        });
        return {
            conversation: prepared,
            transcript: prepared.source.transcript,
            evidence: null,
            completions: [],
        };
    }
    const { row: rendered, completions } = await prepare(row);

    return {
        conversation: null,
        transcript: transcriptOf(rendered),
        evidence: {
            segments: rendered.segments,
            durationSec: durationSecOf(row),
        },
        completions,
    };
}
