import {
    digestExclusiveOf,
    runDigestPart,
    runDigestParts,
    type DigestParts,
} from '../lib/digest-exclusive.util';
import {
    delay,
    MemoryBuildLocks,
    TEST_BUILD_WAIT,
} from './digest-build-lock.fixture';

/**
 * Замок «уже считается» частей дня: вторая генерация ждёт ровно те части,
 * что собирает сосед, и берёт их из кэша; остальные собирает сама. Замок
 * упавшего соседа истекает, сбой соседа снимает замок сразу, зависший
 * сосед не держит дольше предела, «Пересчитать» не ждёт.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';

const logger = () => ({ log: jest.fn(), warn: jest.fn() });

/** Части «ключ → значение» поверх общего кэша в памяти; сборка с паузой. */
function partsOver(
    cache: Map<string, string>,
    keys: readonly number[],
    options: { force?: boolean; buildMs?: number; fail?: boolean } = {},
) {
    const nameOf = (key: number) => `v1:tasks:2026-12-18:${key}`;
    const built: number[][] = [];
    const parts: DigestParts<number, string> = {
        keys,
        nameOf,
        force: options.force ?? false,
        read: jest.fn((wanted: readonly number[]) =>
            Promise.resolve(
                new Map(
                    wanted.flatMap(key => {
                        const value = cache.get(nameOf(key));
                        return value === undefined ? [] : [[key, value]];
                    }),
                ),
            ),
        ),
        build: jest.fn(async (wanted: readonly number[]) => {
            built.push([...wanted]);
            await delay(options.buildMs ?? 20);
            if (options.fail) throw new Error('QUERY_LIMIT_EXCEEDED');
            const result = new Map<number, string>();
            for (const key of wanted) {
                cache.set(nameOf(key), `часть ${key}`);
                result.set(key, `часть ${key}`);
            }
            return result;
        }),
    };
    return { parts, built };
}

describe('runDigestParts', () => {
    it('свободно — сборка под замком, после неё замки сняты', async () => {
        const locks = new MemoryBuildLocks();
        const { parts, built } = partsOver(new Map(), [42]);

        const result = await runDigestParts(
            locks,
            DOMAIN,
            parts,
            logger(),
            TEST_BUILD_WAIT,
        );

        expect(result.get(42)).toBe('часть 42');
        expect(built).toEqual([[42]]);
        expect(locks.taken[0]).toEqual(['v1:tasks:2026-12-18:42']);
        expect(locks.held.size).toBe(0);
    });

    it('две одновременные генерации одной части — Битрикс читается один раз, вторая берёт кэш', async () => {
        const locks = new MemoryBuildLocks();
        const cache = new Map<string, string>();
        const first = partsOver(cache, [42]);
        const second = partsOver(cache, [42]);

        const [a, b] = await Promise.all([
            runDigestParts(
                locks,
                DOMAIN,
                first.parts,
                logger(),
                TEST_BUILD_WAIT,
            ),
            runDigestParts(
                locks,
                DOMAIN,
                second.parts,
                logger(),
                TEST_BUILD_WAIT,
            ),
        ]);

        expect(first.built).toEqual([[42]]);
        expect(second.built).toEqual([]);
        expect(a.get(42)).toBe('часть 42');
        expect(b.get(42)).toBe('часть 42');
    });

    it('другая выборка: совпавшие части ждёт у соседа, остальные собирает сам', async () => {
        const locks = new MemoryBuildLocks();
        const cache = new Map<string, string>();
        const first = partsOver(cache, [1, 2]);
        const second = partsOver(cache, [2, 3]);

        const [, b] = await Promise.all([
            runDigestParts(
                locks,
                DOMAIN,
                first.parts,
                logger(),
                TEST_BUILD_WAIT,
            ),
            runDigestParts(
                locks,
                DOMAIN,
                second.parts,
                logger(),
                TEST_BUILD_WAIT,
            ),
        ]);

        expect(first.built).toEqual([[1, 2]]);
        expect(second.built).toEqual([[3]]);
        expect([...b.keys()].sort()).toEqual([2, 3]);
    });

    it('замок соседа истёк (воркер упал) — второй собирает сам', async () => {
        const locks = new MemoryBuildLocks();
        const { parts, built } = partsOver(new Map(), [42]);
        locks.holdForeign(DOMAIN, parts.nameOf(42), 30);
        const startedAt = Date.now();

        const result = await runDigestParts(
            locks,
            DOMAIN,
            parts,
            logger(),
            TEST_BUILD_WAIT,
        );

        expect(result.get(42)).toBe('часть 42');
        expect(built).toEqual([[42]]);
        expect(Date.now() - startedAt).toBeLessThan(TEST_BUILD_WAIT.waitMs);
    });

    it('сбой первого — замок снят сразу, второй собирает сам, не дожидаясь предела', async () => {
        const locks = new MemoryBuildLocks();
        const cache = new Map<string, string>();
        const failing = partsOver(cache, [42], { fail: true });
        const second = partsOver(cache, [42]);
        const startedAt = Date.now();

        const [a, b] = await Promise.allSettled([
            runDigestParts(
                locks,
                DOMAIN,
                failing.parts,
                logger(),
                TEST_BUILD_WAIT,
            ),
            runDigestParts(
                locks,
                DOMAIN,
                second.parts,
                logger(),
                TEST_BUILD_WAIT,
            ),
        ]);

        expect(a.status).toBe('rejected');
        expect(b.status === 'fulfilled' && b.value.get(42)).toBe('часть 42');
        expect(second.built).toEqual([[42]]);
        expect(locks.held.size).toBe(0);
        expect(Date.now() - startedAt).toBeLessThan(TEST_BUILD_WAIT.waitMs);
    });

    it('замок соседа жив дольше потолка (сосед завис) — собираем сами без замка, warn', async () => {
        const locks = new MemoryBuildLocks();
        const { parts, built } = partsOver(new Map(), [42]);
        locks.holdForeign(DOMAIN, parts.nameOf(42));
        const log = logger();
        const startedAt = Date.now();

        const result = await runDigestParts(locks, DOMAIN, parts, log, {
            waitMs: 60,
            pollMs: 5,
        });

        const elapsed = Date.now() - startedAt;
        expect(result.get(42)).toBe('часть 42');
        expect(built).toEqual([[42]]);
        expect(elapsed).toBeGreaterThanOrEqual(50);
        expect(elapsed).toBeLessThan(1_000);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('замок соседа жив дольше потолка 60 мс'),
        );
    });

    it('потолок считается от начала ожидания: своя долгая сборка в него не входит', async () => {
        const locks = new MemoryBuildLocks();
        const cache = new Map<string, string>();
        // Своя часть 1 собирается 100 мс — дольше потолка 50 мс.
        const { parts, built } = partsOver(cache, [1, 2], { buildMs: 100 });
        locks.holdForeign(DOMAIN, parts.nameOf(2));
        // Сосед дописал часть 2 и снял замок через 120 мс.
        setTimeout(() => {
            cache.set(parts.nameOf(2), 'часть 2 соседа');
            locks.releaseForeign(DOMAIN, parts.nameOf(2));
        }, 120);
        const log = logger();

        const result = await runDigestParts(locks, DOMAIN, parts, log, {
            waitMs: 50,
            pollMs: 5,
        });

        expect(built).toEqual([[1]]);
        expect(result.get(2)).toBe('часть 2 соседа');
        expect(log.warn).not.toHaveBeenCalled();
    });

    it('замок соседа снят, а части в кэше нет (сосед упал) — собираем сами и пишем почему', async () => {
        const locks = new MemoryBuildLocks();
        const { parts, built } = partsOver(new Map(), [42]);
        locks.holdForeign(DOMAIN, parts.nameOf(42));
        setTimeout(() => locks.releaseForeign(DOMAIN, parts.nameOf(42)), 20);
        const log = logger();

        await runDigestParts(locks, DOMAIN, parts, log, TEST_BUILD_WAIT);

        expect(built).toEqual([[42]]);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'сосед упал, остановлен пересчётом или его замок истёк',
            ),
        );
    });

    it('«Пересчитать» не ждёт соседа и не читает кэш', async () => {
        const locks = new MemoryBuildLocks();
        const cache = new Map([['v1:tasks:2026-12-18:42', 'старая']]);
        const { parts, built } = partsOver(cache, [42, 7], { force: true });
        locks.holdForeign(DOMAIN, parts.nameOf(42));
        const startedAt = Date.now();

        const result = await runDigestParts(
            locks,
            DOMAIN,
            parts,
            logger(),
            TEST_BUILD_WAIT,
        );

        expect(built).toEqual([[42, 7]]);
        expect(parts.read).not.toHaveBeenCalled();
        expect(result.get(42)).toBe('часть 42');
        // Свободную часть «Пересчитать» берёт под замок: пусть ждут его.
        expect(locks.taken[0]).toEqual(['v1:tasks:2026-12-18:7']);
        expect(Date.now() - startedAt).toBeLessThan(500);
    });

    it('замки недоступны (Redis) — сборка без замка, warn', async () => {
        const locks = new MemoryBuildLocks();
        jest.spyOn(locks, 'acquire').mockRejectedValue(new Error('redis down'));
        const { parts, built } = partsOver(new Map(), [42]);
        const log = logger();

        const result = await runDigestParts(locks, DOMAIN, parts, log);

        expect(result.get(42)).toBe('часть 42');
        expect(built).toEqual([[42]]);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('redis down'),
        );
    });
});

describe('runDigestPart / digestExclusiveOf', () => {
    it('одна часть: вторая одновременная сборка ждёт и берёт кэш', async () => {
        const locks = new MemoryBuildLocks();
        const exclusive = digestExclusiveOf(
            locks,
            DOMAIN,
            logger(),
            TEST_BUILD_WAIT,
        );
        const cache = new Map<string, number>();
        const build = jest.fn(async () => {
            await delay(20);
            cache.set('v1:pres:2026-12-18', 77);
            return 77;
        });
        const read = () =>
            Promise.resolve(cache.get('v1:pres:2026-12-18') ?? null);

        const values = await Promise.all([
            runDigestPart(exclusive, 'v1:pres:2026-12-18', false, read, build),
            runDigestPart(exclusive, 'v1:pres:2026-12-18', false, read, build),
        ]);

        expect(values).toEqual([77, 77]);
        expect(build).toHaveBeenCalledTimes(1);
    });

    it('без замков — сборка сразу, кэш не перечитывается', async () => {
        const exclusive = digestExclusiveOf(undefined, DOMAIN, logger());
        const read = jest.fn(() => Promise.resolve(null));

        const value = await runDigestPart(
            exclusive,
            'v1:day:2026-12-18',
            false,
            read,
            () => Promise.resolve('день'),
        );

        expect(value).toBe('день');
        expect(read).not.toHaveBeenCalled();
    });
});
