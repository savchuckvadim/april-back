import type { TranscriptSegment, TranscriptSpeaker } from '@lib/call-lib';
import {
    describeLlmError,
    isRetryableLlmError,
    type StructuredLlmGateway,
} from '@lib/llm-gateway';
import { Semaphore } from '@lib/shared';
import {
    buildSpeakerLabelsUserContent,
    CALL_SPEAKER_LABELS_PROMPT,
    CALL_SPEAKER_LABELS_SCHEMA,
    CALL_SPEAKER_LABELS_SCHEMA_NAME,
    parseSpeakerLabelsResponse,
} from '../contracts/call-speaker-labels.contract';
import {
    SPEAKER_LABELS_CONCURRENCY,
    SPEAKER_LABELS_CONTEXT_LINES,
    SPEAKER_LABELS_MAX_ATTEMPTS,
    SPEAKER_LABELS_WINDOW_LINES,
} from './speaker-labels.const';
import {
    buildSpeakerLabelWindows,
    mergeSpeakerLabels,
    type SpeakerLabelWindow,
} from './speaker-labels-window.util';

/**
 * Проход модели «кто говорит» по всей расшифровке: окна по
 * SPEAKER_LABELS_WINDOW_LINES строк (не больше SPEAKER_LABELS_CONCURRENCY
 * одновременно), до SPEAKER_LABELS_MAX_ATTEMPTS попыток на окно — повтор на
 * временный сбой поставщика и на ответ не той формы. Хоть одно окно не
 * разметилось — проход бросает SpeakerLabelsPassError: частичная разметка не
 * сохраняется, следующий разбор попробует заново.
 *
 * Тревогу «не ответил никто» шлюзу велим отложить: разметка не обязательна,
 * разбор без неё идёт как раньше, а сбой поставщика заметят его проходы.
 */

/** Шлюз, как его видит проход: запрос с расходом. */
export type SpeakerLabelsGateway = Pick<
    StructuredLlmGateway,
    'structuredCompletionWithUsage'
>;

export interface SpeakerLabelsPassInput {
    domain: string;
    segments: readonly TranscriptSegment[];
    /** Названия наших организаций (настройка портала). */
    ownOrgNames: readonly string[];
    /** Модель глубокого разбора портала; не задана — модель шлюза по умолчанию. */
    model: string | undefined;
}

export interface SpeakerLabelsPassResult {
    /** Подпись на каждый сегмент по порядку. */
    labels: TranscriptSpeaker[];
    /** Сколько окон (запросов без повторов) понадобилось. */
    windows: number;
}

/** Окно не разметилось ни с одной попытки. */
export class SpeakerLabelsPassError extends Error {}

export async function runSpeakerLabelsPass(
    gateway: SpeakerLabelsGateway,
    input: SpeakerLabelsPassInput,
): Promise<SpeakerLabelsPassResult> {
    const windows = buildSpeakerLabelWindows(
        input.segments.length,
        SPEAKER_LABELS_WINDOW_LINES,
        SPEAKER_LABELS_CONTEXT_LINES,
    );
    const semaphore = new Semaphore(SPEAKER_LABELS_CONCURRENCY);
    const results = await Promise.all(
        windows.map(window =>
            semaphore.run(() => labelWindow(gateway, input, window)),
        ),
    );

    return {
        labels: mergeSpeakerLabels(input.segments.length, windows, results),
        windows: windows.length,
    };
}

/** Подписи строк одного окна; не вышло — SpeakerLabelsPassError. */
async function labelWindow(
    gateway: SpeakerLabelsGateway,
    input: SpeakerLabelsPassInput,
    window: SpeakerLabelWindow,
): Promise<Map<number, TranscriptSpeaker>> {
    const user = buildSpeakerLabelsUserContent({
        segments: input.segments,
        window,
        ownOrgNames: input.ownOrgNames,
    });
    let reason = 'запрос не отправлен';
    for (let attempt = 1; attempt <= SPEAKER_LABELS_MAX_ATTEMPTS; attempt++) {
        try {
            const response = await gateway.structuredCompletionWithUsage(
                CALL_SPEAKER_LABELS_PROMPT,
                user,
                CALL_SPEAKER_LABELS_SCHEMA_NAME,
                CALL_SPEAKER_LABELS_SCHEMA,
                input.domain,
                {
                    ...(input.model ? { model: input.model } : {}),
                    deferExhaustedAlert: true,
                },
            );
            const labels = parseSpeakerLabelsResponse(
                response.result,
                window.from,
                window.to,
            );
            if (labels !== null) return labels;
            reason = 'ответ модели не той формы';
        } catch (error) {
            reason = describeLlmError(error);
            if (!isRetryableLlmError(error)) break;
        }
    }
    throw new SpeakerLabelsPassError(
        `строки ${window.from}–${window.to - 1}: ${reason}`,
    );
}
