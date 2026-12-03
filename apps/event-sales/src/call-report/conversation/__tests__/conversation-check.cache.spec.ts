import {
    ConversationCheckCache,
    conversationCheckCacheKey,
} from '../conversation-check.cache';
import {
    CONVERSATION_CHECK_CACHE_TTL_SEC,
    CONVERSATION_CHECK_VERSION,
} from '../conversation-service.const';
import { fakeRedis, verdict } from './conversation-model.fixture';

/**
 * Кэш ответов проверки «это продолжение?»: ключ из версии задания, вида пары
 * (одна карточка или разные) и номеров двух записей, срок 30 суток, сбой
 * Redis кэш не замечает.
 */
describe('conversationCheckCacheKey', () => {
    it('версия задания, вид пары и номера двух записей по порядку', () => {
        expect(conversationCheckCacheKey('same', 11, 12)).toBe(
            `event-sales:conversation-check:${CONVERSATION_CHECK_VERSION}:same:11:12`,
        );
        expect(conversationCheckCacheKey('different', 11, 12)).toBe(
            `event-sales:conversation-check:${CONVERSATION_CHECK_VERSION}:different:11:12`,
        );
    });

    it('обратный порядок записей — другой ключ', () => {
        expect(conversationCheckCacheKey('same', 12, 11)).not.toBe(
            conversationCheckCacheKey('same', 11, 12),
        );
    });
});

describe('ConversationCheckCache', () => {
    it('кладёт ответ на 30 суток и отдаёт его обратно', async () => {
        const { redis, store } = fakeRedis();
        const cache = new ConversationCheckCache(redis as never);

        await cache.set('same', 1, 2, verdict(true));

        expect(CONVERSATION_CHECK_CACHE_TTL_SEC).toBe(30 * 24 * 60 * 60);
        expect(store.get(conversationCheckCacheKey('same', 1, 2))?.ttlSec).toBe(
            CONVERSATION_CHECK_CACHE_TTL_SEC,
        );
        await expect(cache.get('same', 1, 2)).resolves.toEqual(verdict(true));
    });

    it('кладётся и «нет»', async () => {
        const cache = new ConversationCheckCache(fakeRedis().redis as never);

        await cache.set('same', 1, 2, verdict(false));

        await expect(cache.get('same', 1, 2)).resolves.toEqual(verdict(false));
    });

    it('другая пара — записи нет', async () => {
        const cache = new ConversationCheckCache(fakeRedis().redis as never);
        await cache.set('same', 1, 2, verdict(true));

        await expect(cache.get('same', 2, 3)).resolves.toBeUndefined();
    });

    it('ответ для «одной карточки» не обслуживает ту же пару как «разные карточки» и наоборот', async () => {
        const cache = new ConversationCheckCache(fakeRedis().redis as never);
        await cache.set('same', 1, 2, verdict(true));
        await cache.set('different', 3, 4, verdict(false));

        await expect(cache.get('different', 1, 2)).resolves.toBeUndefined();
        await expect(cache.get('same', 3, 4)).resolves.toBeUndefined();
    });

    it('в кэше не объект — записи нет', async () => {
        const { redis, store } = fakeRedis();
        store.set(conversationCheckCacheKey('same', 1, 2), {
            value: JSON.stringify('мусор'),
            ttlSec: 1,
        });

        await expect(
            new ConversationCheckCache(redis as never).get('same', 1, 2),
        ).resolves.toBeUndefined();
    });

    it('сбой Redis не бросает: чтение пусто, запись молчит', async () => {
        const cache = new ConversationCheckCache(
            fakeRedis(true).redis as never,
        );

        await expect(cache.get('same', 1, 2)).resolves.toBeUndefined();
        await expect(
            cache.set('same', 1, 2, verdict(true)),
        ).resolves.toBeUndefined();
    });

    it('без Redis кэш всегда пуст', async () => {
        const cache = new ConversationCheckCache(undefined);

        await cache.set('same', 1, 2, verdict(true));

        await expect(cache.get('same', 1, 2)).resolves.toBeUndefined();
    });
});
