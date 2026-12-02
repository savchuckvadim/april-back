import type { Logger } from '@nestjs/common';
import {
    renderTranscriptWithTimecodes,
    withoutSpeakerLabels,
    type TranscriptionPipelineView,
    type TranscriptionStoreService,
} from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';
import type { AnalysisEvidenceSource } from '../../agent-gate/services/agent-analysis-intake.types';
import { durationSecOf } from '../../agent-gate/services/agent-analysis-prepare.util';
import type { ConversationResolution } from '../conversation/conversation-source.types';
import { preparedConversationOf } from './speaker-labels-conversation.util';
import type {
    SpeakerLabeller,
    SpeakerLabelsSettings,
} from './speaker-labels-row.util';

/**
 * Вход глубокого разбора автоконвейера с подписями говорящих. Зовётся после
 * классификации и гейтов (нерелевантный, короче порога типа, глубокий разбор
 * выключен), до первого прохода разбора: разметка оплачивается только у
 * звонков, которые действительно разбираются. Подписи сохраняются в строку
 * (режим persist); настройка выключена (значение процессор уже прочитал) —
 * расшифровка без подписей, без лишних чтений настроек и строк.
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

/** Звонок, по которому собирается вход разбора. */
export interface DeepAnalysisCall {
    row: TranscriptionPipelineView;
    /** Разговор из нескольких записей (собран первичным разбором без подписей). */
    conversation: ConversationResolution | null;
    domain: string;
    /** Настройки портала — уже прочитанные процессором (разметка их не читает). */
    settings: SpeakerLabelsSettings;
}

export async function deepAnalysisInputOf(
    labeller: SpeakerLabeller | undefined,
    store: Pick<TranscriptionStoreService, 'findPipelineById'>,
    logger: Pick<Logger, 'warn'>,
    call: DeepAnalysisCall,
): Promise<DeepAnalysisInput> {
    const { row, conversation, domain } = call;
    if (!labeller) {
        return {
            conversation,
            transcript: conversation?.source.transcript ?? transcriptOf(row),
            evidence: null,
            completions: [],
        };
    }
    if (!call.settings.speakerLabelsEnabled) return withoutLabelsInput(call);
    const prepare = (item: TranscriptionPipelineView) =>
        labeller.prepareRow(item, domain, 'persist', call.settings);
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

/**
 * Разметка выключена — как до неё: без обращений к модели, к настройкам и к
 * базе. Разговор первичный разбор уже собрал без подписей. У одиночной
 * записи сохранённые подписи снимаются на месте; снимать нечего — приём
 * читает строку сам, ровно как раньше (evidence null).
 */
function withoutLabelsInput(call: DeepAnalysisCall): DeepAnalysisInput {
    const { row, conversation } = call;
    if (conversation) {
        return {
            conversation,
            transcript: conversation.source.transcript,
            evidence: null,
            completions: [],
        };
    }
    const plain = withoutSpeakerLabels(row);

    return {
        conversation: null,
        transcript: transcriptOf(plain),
        evidence:
            plain === row
                ? null
                : { segments: plain.segments, durationSec: durationSecOf(row) },
        completions: [],
    };
}
