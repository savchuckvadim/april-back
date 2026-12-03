import type { TranscriptSpeaker } from '@lib/call-lib';
import {
    describeLlmError,
    isRetryableLlmError,
    type StructuredLlmGateway,
    type StructuredLlmResponse,
} from '@lib/llm-gateway';
import type { SpeakerLabelsHint } from '../contracts/call-speaker-labels-hint.contract';
import {
    buildSpeakerLabelsUserContent,
    CALL_SPEAKER_LABELS_SCHEMA,
    CALL_SPEAKER_LABELS_SCHEMA_NAME,
    parseSpeakerLabelsResponse,
    speakerLabelsPromptOf,
    type SpeakerLabelLine,
} from '../contracts/call-speaker-labels.contract';
import {
    SPEAKER_LABELS_DEADLINE_MS,
    SPEAKER_LABELS_MAX_ATTEMPTS,
    SPEAKER_LABELS_MAX_REQUESTS,
    SPEAKER_LABELS_MIN_COVERAGE,
} from './speaker-labels.const';
import {
    requiredAnswers,
    windowLabels,
    windowSize,
    type SpeakerLabelWindow,
} from './speaker-labels-window.util';

/**
 * Запросы к модели по одной расшифровке: окна по очереди, до
 * SPEAKER_LABELS_MAX_ATTEMPTS попыток на окно. Повтор — на временный сбой
 * поставщика, на ответ не той формы и на ответ, покрывший меньше
 * SPEAKER_LABELS_MIN_COVERAGE строк окна. Запросов всего не больше
 * `maxRequests`, весь проход — не дольше `deadlineMs`: вышел запас или срок
 * — SpeakerLabelsPassError. Один экземпляр — на один проход: счётчик и
 * ответы с расходом принадлежат конкретной расшифровке.
 *
 * Тревогу «не ответил никто» шлюзу велим отложить: разметка не обязательна,
 * разбор без неё идёт как раньше, а сбой поставщика заметят его проходы.
 */

/** Шлюз, как его видит проход: запрос с расходом. */
export type SpeakerLabelsGateway = Pick<
    StructuredLlmGateway,
    'structuredCompletionWithUsage'
>;

/** Пределы прохода; по умолчанию — константы, в тестах — свои. */
export interface SpeakerLabelsLimits {
    maxRequests: number;
    deadlineMs: number;
}

export const DEFAULT_SPEAKER_LABELS_LIMITS: SpeakerLabelsLimits = {
    maxRequests: SPEAKER_LABELS_MAX_REQUESTS,
    deadlineMs: SPEAKER_LABELS_DEADLINE_MS,
};

/** Проход не удался: окно не разметилось, кончился запас запросов или срок. */
export class SpeakerLabelsPassError extends Error {}

/** Что общее у всех окон одной расшифровки. */
export interface SpeakerLabelsRunContext {
    domain: string;
    /** Модель глубокого разбора портала; не задана — модель шлюза по умолчанию. */
    model: string | undefined;
    ownOrgNames: readonly string[];
    lines: readonly SpeakerLabelLine[];
    /** Подсказка «кто в разговоре» — в каждый запрос; нет — задание без неё. */
    hint?: SpeakerLabelsHint | null;
}

export class SpeakerLabelsRun {
    /** Ответы модели с расходом — все полученные, в том числе отвергнутые. */
    readonly completions: StructuredLlmResponse[] = [];
    private sent = 0;
    private readonly deadlineAt: number;
    /** Задание (system) — одно на все окна прохода. */
    private readonly system: string;

    constructor(
        private readonly gateway: SpeakerLabelsGateway,
        private readonly context: SpeakerLabelsRunContext,
        private readonly limits: SpeakerLabelsLimits = DEFAULT_SPEAKER_LABELS_LIMITS,
    ) {
        this.deadlineAt = Date.now() + limits.deadlineMs;
        this.system = speakerLabelsPromptOf(context.hint);
    }

    /** Сколько запросов ушло к модели, включая повторы. */
    get requestsSent(): number {
        return this.sent;
    }

    /**
     * Подписи строк окна по порядку; `assigned` — подписи строк до окна (ими
     * подписан контекст до). Не вышло — SpeakerLabelsPassError.
     */
    async labelWindow(
        window: SpeakerLabelWindow,
        assigned: readonly TranscriptSpeaker[],
    ): Promise<TranscriptSpeaker[]> {
        const user = buildSpeakerLabelsUserContent({
            lines: this.context.lines,
            window,
            assigned,
            ownOrgNames: this.context.ownOrgNames,
            hint: this.context.hint,
        });
        const required = requiredAnswers(window, SPEAKER_LABELS_MIN_COVERAGE);
        let reason = 'запрос не отправлен';
        for (
            let attempt = 1;
            attempt <= SPEAKER_LABELS_MAX_ATTEMPTS;
            attempt++
        ) {
            let raw: unknown;
            try {
                raw = await this.send(user);
            } catch (error) {
                if (error instanceof SpeakerLabelsPassError) throw error;
                reason = describeLlmError(error);
                if (!isRetryableLlmError(error)) break;
                continue;
            }
            const answered = parseSpeakerLabelsResponse(
                raw,
                window.from,
                window.to,
            );
            if (answered === null) {
                reason = 'ответ модели не той формы';
            } else if (answered.size < required) {
                reason = `ответ покрыл ${answered.size} из ${windowSize(window)} строк`;
            } else {
                return windowLabels(window, answered);
            }
        }
        throw new SpeakerLabelsPassError(
            `строки ${window.from}–${window.to - 1}: ${reason}`,
        );
    }

    /** Один запрос в пределах запаса и срока прохода. */
    private async send(user: string): Promise<unknown> {
        if (this.sent >= this.limits.maxRequests) {
            throw new SpeakerLabelsPassError(
                `запросов к модели больше предела ${this.limits.maxRequests}`,
            );
        }
        const left = this.deadlineAt - Date.now();
        if (left <= 0) throw expired(this.limits.deadlineMs);
        this.sent += 1;
        const response = await withDeadline(
            this.gateway.structuredCompletionWithUsage(
                this.system,
                user,
                CALL_SPEAKER_LABELS_SCHEMA_NAME,
                CALL_SPEAKER_LABELS_SCHEMA,
                this.context.domain,
                {
                    ...(this.context.model
                        ? { model: this.context.model }
                        : {}),
                    deferExhaustedAlert: true,
                },
            ),
            left,
            this.limits.deadlineMs,
        );
        this.completions.push(response);

        return response.result;
    }
}

const expired = (deadlineMs: number): SpeakerLabelsPassError =>
    new SpeakerLabelsPassError(
        `проход не уложился в ${Math.round(deadlineMs / 1000)} с`,
    );

/** Ответ не позже `leftMs`; не успел — SpeakerLabelsPassError (запрос не ждём). */
function withDeadline<T>(
    request: Promise<T>,
    leftMs: number,
    deadlineMs: number,
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(expired(deadlineMs)), leftMs);
    });

    return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}
