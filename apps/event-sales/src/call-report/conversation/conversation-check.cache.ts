import { RedisJsonCache } from '@lib/core/redis/redis-json-cache';
import type { RedisService } from '@lib/core/redis/redis.service';
import { isRecord } from '../long-call/long-call-parse.util';
import {
    CONVERSATION_CHECK_CACHE_KEY_PREFIX,
    CONVERSATION_CHECK_CACHE_TTL_SEC,
    CONVERSATION_CHECK_VERSION,
} from './conversation-service.const';

/**
 * Кэш ответов модели на вопрос «вторая запись продолжает первую?». Повторный
 * разбор того же звонка (догон, переразбор) не платит за проверку заново.
 *
 * Ключ — номера двух записей и версия задания. Кладём сырой ответ модели, а
 * не разобранный: правило разбора (склеиваем только при уверенном «да»)
 * применяется заново при чтении. Кладутся и «да», и «нет»; сорвавшийся и
 * неразобранный ответ вызывающий не кладёт.
 *
 * Сбой Redis кэш не замечает (RedisJsonCache не бросает): запрос идёт к модели.
 */

/** Сырой ответ модели, который разобрался (объект). */
export type ConversationCheckAnswer = Record<string, unknown>;

const isCheckAnswer = (value: unknown): value is ConversationCheckAnswer =>
    isRecord(value);

/** Ключ записи: версия задания и номера двух записей по порядку. */
export function conversationCheckCacheKey(
    previousId: number,
    nextId: number,
): string {
    return `${CONVERSATION_CHECK_CACHE_KEY_PREFIX}:${CONVERSATION_CHECK_VERSION}:${previousId}:${nextId}`;
}

/** Кэш проверок пар на одном Redis; без Redis — всегда пусто. */
export class ConversationCheckCache {
    private readonly cache: RedisJsonCache<ConversationCheckAnswer>;

    constructor(redis: RedisService | undefined) {
        this.cache = new RedisJsonCache<ConversationCheckAnswer>(redis, {
            name: 'conversation-check',
            ttlSec: CONVERSATION_CHECK_CACHE_TTL_SEC,
            guard: isCheckAnswer,
        });
    }

    /** Ответ из кэша; записи нет или Redis недоступен — undefined. */
    get(
        previousId: number,
        nextId: number,
    ): Promise<ConversationCheckAnswer | undefined> {
        return this.cache.get(conversationCheckCacheKey(previousId, nextId));
    }

    /** Кладёт ответ на 30 суток; сбой записи молчит. */
    set(
        previousId: number,
        nextId: number,
        answer: ConversationCheckAnswer,
    ): Promise<void> {
        return this.cache.set(
            conversationCheckCacheKey(previousId, nextId),
            answer,
        );
    }
}
