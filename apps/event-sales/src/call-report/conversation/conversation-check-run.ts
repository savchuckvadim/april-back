import type { Logger } from '@nestjs/common';
import type { TranscriptionPipelineView } from '@lib/call-lib';
import {
    describeLlmError,
    isRetryableLlmError,
    type StructuredLlmGateway,
    type StructuredLlmResponse,
} from '@lib/llm-gateway';
import {
    CALL_CONTINUATION_PROMPT,
    CALL_CONTINUATION_SCHEMA,
    CALL_CONTINUATION_SCHEMA_NAME,
    buildCallContinuationUserContent,
    parseCallContinuationResponse,
} from '../contracts/call-continuation.contract';
import { isRecord } from '../long-call/long-call-parse.util';
import type { ConversationCheckCache } from './conversation-check.cache';
import { CONVERSATION_CHECK_MAX_ATTEMPTS } from './conversation-service.const';
import { pairGapSec, singleSourceOf } from './conversation-source.util';

/**
 * Проверка соседних записей моделью («вторая запись продолжает первую?») по
 * одному разговору. Один экземпляр — на один вызов resolve: счётчики и
 * собранные ответы принадлежат конкретному разговору, поэтому в
 * @Injectable-сервисе их держать нельзя.
 *
 * Правила запроса: кэш → до двух попыток. Повтор — на временную ошибку
 * поставщика и на ответ, который не разобрался. Не вышло — пара считается НЕ
 * продолжением (в кэш не кладётся), в журнал уходит предупреждение. Тревогу о
 * сбое модели отсюда не шлём: шлюзу всегда говорим её откладывать, а сам
 * сбой для разбора не критичен — записи просто разберутся по одной.
 */

/** Шлюз, как его видит проверка: запрос с расходом. */
export type ConversationGateway = Pick<
    StructuredLlmGateway,
    'structuredCompletionWithUsage'
>;

/** Журнал: предупреждения о сбоях. */
export type ConversationLogger = Pick<Logger, 'warn'>;

/** Подтверждённый отрезок цепочки: номера первой и последней записи (включительно). */
export interface ConfirmedRange {
    from: number;
    to: number;
}

export class ConversationCheckRun {
    /** Ответы модели с расходом — только полученные, кэш сюда не входит. */
    readonly completions: StructuredLlmResponse[] = [];
    private sent = 0;
    private hits = 0;

    constructor(
        private readonly gateway: ConversationGateway,
        private readonly cache: ConversationCheckCache,
        private readonly logger: ConversationLogger,
        private readonly domain: string,
    ) {}

    /** Сколько запросов ушло к модели, включая сорвавшиеся и повторы. */
    get requestsSent(): number {
        return this.sent;
    }

    /** Сколько проверок взято из кэша. */
    get cacheHits(): number {
        return this.hits;
    }

    /**
     * Подтверждённые записи подряд вокруг якоря. Пары проверяются по очереди:
     * сначала назад (якорь и предыдущая, затем предыдущая и та, что перед
     * ней…), потом вперёд; на первой неподтверждённой паре в каждую сторону
     * останавливаемся — дальше не спрашиваем.
     */
    async confirmAround(
        rows: readonly TranscriptionPipelineView[],
        anchorIndex: number,
    ): Promise<ConfirmedRange> {
        let from = anchorIndex;
        while (
            from > 0 &&
            (await this.isContinuation(rows[from - 1], rows[from]))
        ) {
            from -= 1;
        }
        let to = anchorIndex;
        while (
            to < rows.length - 1 &&
            (await this.isContinuation(rows[to], rows[to + 1]))
        ) {
            to += 1;
        }

        return { from, to };
    }

    /** Продолжает ли `next` разговор `previous`: из кэша или от модели. */
    private async isContinuation(
        previous: TranscriptionPipelineView,
        next: TranscriptionPipelineView,
    ): Promise<boolean> {
        const previousId = Number(previous.id);
        const nextId = Number(next.id);
        const cached = await this.cache.get(previousId, nextId);
        const cachedVerdict =
            cached === undefined ? null : parseCallContinuationResponse(cached);
        if (cachedVerdict !== null) {
            this.hits += 1;

            return cachedVerdict.continuation;
        }
        const user = buildCallContinuationUserContent({
            previousText: singleSourceOf(previous).transcript,
            nextText: singleSourceOf(next).transcript,
            gapSec: pairGapSec(previous, next),
        });
        const answer = await this.ask(previousId, nextId, user);
        if (answer === null) return false;
        await this.cache.set(previousId, nextId, answer.raw);

        return answer.continuation;
    }

    /**
     * Ответ модели по паре: до двух попыток. Не вышло — null (пара не
     * продолжение, предупреждение уже в журнале).
     */
    private async ask(
        previousId: number,
        nextId: number,
        user: string,
    ): Promise<{ continuation: boolean; raw: Record<string, unknown> } | null> {
        const title = `записи ${previousId} и ${nextId}`;
        for (
            let attempt = 1;
            attempt <= CONVERSATION_CHECK_MAX_ATTEMPTS;
            attempt++
        ) {
            let raw: unknown;
            try {
                raw = await this.send(user);
            } catch (error) {
                const retry =
                    attempt < CONVERSATION_CHECK_MAX_ATTEMPTS &&
                    isRetryableLlmError(error);
                this.logger.warn(
                    `Разговор из нескольких записей (${this.domain}), ${title}: запрос не удался (попытка ${attempt}${retry ? ', повторим' : ''}): ${describeLlmError(error)}`,
                );
                if (retry) continue;
                break;
            }
            const verdict = parseCallContinuationResponse(raw);
            if (verdict !== null && isRecord(raw)) {
                return { continuation: verdict.continuation, raw };
            }
            this.logger.warn(
                `Разговор из нескольких записей (${this.domain}), ${title}: ответ не разобрался (попытка ${attempt})`,
            );
        }
        this.logger.warn(
            `Разговор из нескольких записей (${this.domain}), ${title}: проверка не удалась — записи считаются отдельными разговорами`,
        );

        return null;
    }

    /** Один запрос к модели; тревогу «не ответил никто» шлюз откладывает и не шлёт. */
    private async send(user: string): Promise<unknown> {
        this.sent += 1;
        const response = await this.gateway.structuredCompletionWithUsage(
            CALL_CONTINUATION_PROMPT,
            user,
            CALL_CONTINUATION_SCHEMA_NAME,
            CALL_CONTINUATION_SCHEMA,
            this.domain,
            { deferExhaustedAlert: true },
        );
        this.completions.push(response);

        return response.result;
    }
}
