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
    isConfidentContinuation,
    readCallContinuationAnswer,
    type CallContinuationAnswer,
} from '../contracts/call-continuation.contract';
import { isRecord } from '../long-call/long-call-parse.util';
import type { ConversationCheckCache } from './conversation-check.cache';
import { pairCardsOf, pairEntitiesOf } from './conversation-entity.util';
import {
    formatPairCheckLog,
    formatShadowCheckLog,
} from './conversation-log.util';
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
 * продолжением (в кэш не кладётся), о каждой попытке — предупреждение. Тревогу
 * о сбое модели отсюда не шлём: шлюзу всегда говорим её откладывать, а сам
 * сбой для разбора не критичен — записи просто разберутся по одной.
 *
 * Записи разных карточек CRM: модели говорится, что карточки разные, и
 * называются обе. Журнал (уровень log): пара, которая не склеилась (отказ,
 * неуверенность, сбой), пара разных карточек и теневая проверка, ответ на
 * которую пришёл от модели, — ответ и уверенность модели, без её пояснения.
 */

/** Шлюз, как его видит проверка: запрос с расходом. */
export type ConversationGateway = Pick<
    StructuredLlmGateway,
    'structuredCompletionWithUsage'
>;

/** Журнал: предупреждения о сбоях и строки по проверенным парам. */
export type ConversationLogger = Pick<Logger, 'warn' | 'log'>;

/** Подтверждённый отрезок цепочки: номера первой и последней записи (включительно). */
export interface ConfirmedRange {
    from: number;
    to: number;
}

/** Ответ по паре: от модели или из кэша; null — проверка не удалась. */
interface PairAnswer {
    answer: CallContinuationAnswer | null;
    cached: boolean;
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
        /** Названия сущностей CRM по номеру записи — для подписи карточек модели. */
        private readonly entityNames: ReadonlyMap<number, string> = new Map(),
    ) {}

    /** Сколько запросов ушло к модели, включая сорвавшиеся и повторы. */
    get requestsSent(): number {
        return this.sent;
    }

    /** Сколько проверок взято из кэша. */
    get cacheHits(): number {
        return this.hits;
    }

    /** Токенов в полученных ответах; поставщик не сообщил — не в счёт. */
    get tokensSpent(): number {
        return this.completions.reduce(
            (sum, response) => sum + (response.usage.totalTokens ?? 0),
            0,
        );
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

    /**
     * Теневая проверка пары записей разных карточек: модель спрашивается, в
     * журнал — была бы склейка; записи не склеиваются. Ответ из кэша в журнал
     * не пишется: пару уже записали, когда её проверяли от другой записи
     * (иначе одна пара попадала бы в журнал дважды). Пара одной карточки —
     * ничего не делается.
     */
    async shadowCheck(
        previous: TranscriptionPipelineView,
        next: TranscriptionPipelineView,
    ): Promise<void> {
        const otherEntity = pairEntitiesOf(previous, next);
        if (otherEntity === null) return;
        const { answer, cached } = await this.answerFor(previous, next);
        if (cached) return;
        this.logger.log(
            formatShadowCheckLog({
                domain: this.domain,
                previousId: Number(previous.id),
                nextId: Number(next.id),
                answer,
                glued: answer !== null && isConfidentContinuation(answer),
                otherEntity,
            }),
        );
    }

    /**
     * Продолжает ли `next` разговор `previous`. Строка журнала — когда пара не
     * склеена (отказ, неуверенность, сбой) или записи в разных карточках.
     */
    private async isContinuation(
        previous: TranscriptionPipelineView,
        next: TranscriptionPipelineView,
    ): Promise<boolean> {
        const { answer, cached } = await this.answerFor(previous, next);
        const glued = answer !== null && isConfidentContinuation(answer);
        const otherEntity = pairEntitiesOf(previous, next);
        if (!glued || otherEntity !== null) {
            this.logger.log(
                formatPairCheckLog({
                    domain: this.domain,
                    previousId: Number(previous.id),
                    nextId: Number(next.id),
                    answer,
                    glued,
                    cached,
                    otherEntity,
                }),
            );
        }

        return glued;
    }

    /**
     * Ответ по паре: из кэша или от модели (удавшийся кладётся в кэш). Ключ
     * кэша — с видом пары (одна карточка или разные): он сказан модели.
     */
    private async answerFor(
        previous: TranscriptionPipelineView,
        next: TranscriptionPipelineView,
    ): Promise<PairAnswer> {
        const previousId = Number(previous.id);
        const nextId = Number(next.id);
        const cards = pairCardsOf(previous, next, this.entityNames);
        const stored = await this.cache.get(cards.kind, previousId, nextId);
        const cachedAnswer =
            stored === undefined ? null : readCallContinuationAnswer(stored);
        if (cachedAnswer !== null) {
            this.hits += 1;

            return { answer: cachedAnswer, cached: true };
        }
        const user = buildCallContinuationUserContent({
            previousText: singleSourceOf(previous).transcript,
            nextText: singleSourceOf(next).transcript,
            gapSec: pairGapSec(previous, next),
            cards,
        });
        const asked = await this.ask(previousId, nextId, user);
        if (asked !== null) {
            await this.cache.set(cards.kind, previousId, nextId, asked.raw);
        }

        return { answer: asked?.answer ?? null, cached: false };
    }

    /**
     * Ответ модели по паре: до двух попыток. Не вышло — null (пара не
     * продолжение, предупреждения о попытках уже в журнале).
     */
    private async ask(
        previousId: number,
        nextId: number,
        user: string,
    ): Promise<{
        answer: CallContinuationAnswer;
        raw: Record<string, unknown>;
    } | null> {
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
            const answer = readCallContinuationAnswer(raw);
            if (answer !== null && isRecord(raw)) return { answer, raw };
            this.logger.warn(
                `Разговор из нескольких записей (${this.domain}), ${title}: ответ не разобрался (попытка ${attempt})`,
            );
        }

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
