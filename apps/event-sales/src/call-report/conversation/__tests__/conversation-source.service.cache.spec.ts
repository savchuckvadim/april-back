import { conversationCheckCacheKey } from '../conversation-check.cache';
import {
    confirmedPairs,
    fakeRedis,
    verdict,
} from './conversation-model.fixture';
import {
    DOMAIN,
    MODE_ON,
    at,
    chainRows,
    makeConversationService,
    makeRow,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.resolve — кэш проверок в Redis (подставном) и
 * отсутствие состояния на звонок в сервисе.
 */

const ids = (rows: { id: string }[] | undefined) => rows?.map(row => row.id);

describe('ConversationSourceService.resolve — кэш проверок', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('второй resolve не делает запросов к модели, расход пуст', async () => {
        const redis = fakeRedis();
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            redis,
        });

        const first = await service.resolve(DOMAIN, 2);
        expect(calls).toHaveLength(1);
        expect(first?.completions).toHaveLength(1);

        const second = await service.resolve(DOMAIN, 2);

        expect(calls).toHaveLength(1);
        expect(ids(second?.rows)).toEqual(['1', '2']);
        expect(second?.completions).toEqual([]);
        expect(second?.source).toEqual(first?.source);
    });

    it('кэш по паре, а не по якорю: с другой записи разговора модель тоже не спрашивают', async () => {
        const redis = fakeRedis();
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            redis,
        });

        await service.resolve(DOMAIN, 2);
        const fromFirst = await service.resolve(DOMAIN, 1);

        expect(calls).toHaveLength(1);
        expect(ids(fromFirst?.rows)).toEqual(['1', '2']);
        expect(fromFirst?.anchorIsMain).toBe(false);
    });

    it('«нет» тоже кэшируется: второй resolve снова null и без запросов', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            redis: fakeRedis(),
            handler: () => verdict(false),
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(1);
    });

    it('«да», но low — кэшируется как «нет»', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            redis: fakeRedis(),
            handler: () => verdict(true, 'low'),
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();
        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(1);
    });

    it('ключ — номера двух записей и версия задания, срок — 30 суток', async () => {
        const redis = fakeRedis();
        const { service } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            redis,
        });

        await service.resolve(DOMAIN, 2);

        expect([...redis.store.keys()]).toEqual([
            'event-sales:conversation-check:v2:1:2',
        ]);
        expect(redis.client.set).toHaveBeenCalledWith(
            'event-sales:conversation-check:v2:1:2',
            expect.any(String),
            'EX',
            2_592_000,
        );
    });

    it('в журнале видно, сколько проверок взято из кэша', async () => {
        const log = spyOnServiceLog();
        const { service } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            redis: fakeRedis(),
        });

        await service.resolve(DOMAIN, 2);
        await service.resolve(DOMAIN, 2);

        const lines = log.log.mock.calls.map(([line]) => String(line));
        expect(lines[0]).toContain('проверок у модели 1, из кэша 0');
        expect(lines[1]).toContain('проверок у модели 0, из кэша 1');
    });

    it('в кэше мусор — идём к модели', async () => {
        const redis = fakeRedis();
        redis.store.set(conversationCheckCacheKey(1, 2), {
            value: JSON.stringify({ continuation: 'может быть' }),
            ttlSec: 100,
        });
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            redis,
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(calls).toHaveLength(1);
        expect(ids(found?.rows)).toEqual(['1', '2']);
    });

    it('сбой Redis не роняет: идём к модели, разговор найден', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            redis: fakeRedis(true),
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(calls).toHaveLength(1);
    });

    it('без Redis в приложении работает так же, кэша просто нет', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
        });

        await service.resolve(DOMAIN, 2);
        await service.resolve(DOMAIN, 2);

        expect(calls).toHaveLength(2);
    });
});

describe('ConversationSourceService — состояния на звонок нет', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('два разговора разбираются одновременно, ответы и расход не смешиваются', async () => {
        // Второй разговор — по другой сделке тем же днём, через пять часов.
        const rows = [
            ...chainRows(2),
            makeRow(3, { entityId: '9002', callStartedAt: at(18_000) }),
            makeRow(4, { entityId: '9002', callStartedAt: at(18_120) }),
        ];
        const { service, calls } = makeConversationService({
            rows,
            settings: MODE_ON,
            handler: confirmedPairs(['1-2', '3-4']),
        });

        const [first, second] = await Promise.all([
            service.resolve(DOMAIN, 2),
            service.resolve(DOMAIN, 3),
        ]);

        expect(ids(first?.rows)).toEqual(['1', '2']);
        expect(ids(second?.rows)).toEqual(['3', '4']);
        expect(first?.completions).toHaveLength(1);
        expect(second?.completions).toHaveLength(1);
        expect(calls).toHaveLength(2);
    });

    it('после разборов поля сервиса те же, что до них', async () => {
        const { service } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
        });
        const fields = () =>
            Object.entries(service as unknown as Record<string, unknown>);
        const before = fields();

        await service.resolve(DOMAIN, 2);
        await service.resolve(DOMAIN, 1);

        const after = fields();
        expect(after.map(([name]) => name)).toEqual(
            before.map(([name]) => name),
        );
        after.forEach(([, value], index) => {
            expect(value).toBe(before[index][1]);
        });
        expect(before.map(([name]) => name)).not.toContain('bitrix');
    });
});
