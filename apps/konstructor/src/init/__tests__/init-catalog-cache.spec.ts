import { Logger } from '@nestjs/common';
import { CATALOG_VERSION_KEY } from '@lib/core/catalog-version';
import type { RedisService } from '@lib/core/redis/redis.service';
import {
    createInMemoryRedis,
    type InMemoryRedis,
} from '@lib/core/redis/testing/in-memory-redis';
import type { RabsVatService } from '@lib/garant';
import type { KonstructorInitDataDto } from '../dto/response-init-data.dto';
import type {
    KonstructorInitAssembly,
    KonstructorInitUseCase,
} from '../konstructor-init.use-case';
import {
    INIT_CATALOG_CACHE_TTL_SEC,
    INIT_CATALOG_FRESH_MS,
    initCatalogCacheKey,
    type InitCatalogCacheEntry,
} from '../lib/init-catalog-cache';
import { composeInitCatalogVersion } from '../lib/init-catalog-version';
import { InitCatalogCacheService } from '../services/init-catalog-cache.service';

/**
 * Кэш каталога init/data — stale-while-revalidate: свежая запись отдаётся
 * как есть; устаревшая (другая версия или старше 6 ч) отдаётся сразу, а
 * каталог пересобирается в фоне; записи нет — сборка в запросе. В кэш
 * попадает только полная сборка, версия которой не сменилась за время
 * сборки. Любая беда с Redis — сборка из базы, version: null.
 */

const DOMAIN = 'april-garant.bitrix24.ru';
const KEY = initCatalogCacheKey(DOMAIN);
const VAT = 1.22;

/** Каталог с меткой в contracts.current: по ней видно, какая сборка отдана */
const catalog = (mark: number): KonstructorInitDataDto => ({
    complects: { prof: [], universal: [] },
    infoblocks: [],
    regions: [],
    contracts: { current: [mark], items: [] },
    supplies: [],
    prices: [],
    services: { lt: [], ltPackages: [], consalting: [], star: [] },
    measures: [],
});

const markOf = (value: { contracts: { current: number[] } }): number =>
    value.contracts.current[0];

const versionOf = (token: string, vat: number = VAT): string =>
    composeInitCatalogVersion(token, vat);

/** Отложенный ответ: тест сам решает, когда «база» ответит */
const deferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => {
        resolve = done;
    });
    return { promise, resolve };
};

/** Дать фоновой пересборке доработать */
const settle = async () => {
    for (let step = 0; step < 20; step += 1) {
        await new Promise(resolve => setImmediate(resolve));
    }
};

const assembly = (
    mark: number,
    complete: boolean = true,
): KonstructorInitAssembly => ({ catalog: catalog(mark), complete });

const setup = (redis?: RedisService) => {
    const memory: InMemoryRedis = createInMemoryRedis();
    const assemble = jest.fn<Promise<KonstructorInitAssembly>, [string]>();
    const coefficient = jest.fn<Promise<number>, []>().mockResolvedValue(VAT);
    const service = new InitCatalogCacheService(
        { assemble } as unknown as KonstructorInitUseCase,
        { coefficient } as unknown as RabsVatService,
        redis ?? memory.redis,
    );
    const putEntry = (entry: InitCatalogCacheEntry) =>
        memory.store.set(KEY, JSON.stringify(entry));
    const readEntry = (): InitCatalogCacheEntry | undefined => {
        const raw = memory.store.get(KEY);
        return raw ? (JSON.parse(raw) as InitCatalogCacheEntry) : undefined;
    };
    return { memory, assemble, coefficient, service, putEntry, readEntry };
};

describe('init/data: кэш каталога', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('записи нет — сборка в запросе, запись кладётся под текущей версией', async () => {
        const { memory, assemble, service, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        assemble.mockResolvedValue(assembly(1));

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(1);
        expect(response.version).toBe(versionOf('tok-1'));
        expect(assemble).toHaveBeenCalledTimes(1);
        expect(assemble).toHaveBeenCalledWith(DOMAIN);
        expect(readEntry()).toMatchObject({
            version: versionOf('tok-1'),
            catalog: { contracts: { current: [1] } },
        });
        expect(memory.ttlByKey.get(KEY)).toBe(INIT_CATALOG_CACHE_TTL_SEC);
    });

    it('версия ответа совпадает с init/version, пока каталог не менялся', async () => {
        const { memory, assemble, service } = setup();
        assemble.mockResolvedValue(assembly(1));

        const response = await service.data(DOMAIN);

        expect(response.version).not.toBeNull();
        await expect(service.version()).resolves.toBe(response.version);
        // ключа не было — токен поставлен при первом чтении и не менялся
        expect(memory.store.get(CATALOG_VERSION_KEY)).toEqual(
            expect.any(String),
        );
    });

    it('свежая запись с текущей версией — отдаётся без сборки', async () => {
        const { memory, assemble, service, putEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        putEntry({
            version: versionOf('tok-1'),
            builtAt: Date.now() - 1000,
            catalog: catalog(7),
        });

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(7);
        expect(response.version).toBe(versionOf('tok-1'));
        expect(assemble).not.toHaveBeenCalled();
    });

    it('версия сменилась — сразу отдана старая запись, фоновая пересборка запущена один раз', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry({
            version: versionOf('tok-1'),
            builtAt: Date.now() - 1000,
            catalog: catalog(1),
        });
        const fresh = deferred<KonstructorInitAssembly>();
        assemble.mockReturnValue(fresh.promise);

        // два открытия подряд, пока пересборка в пути
        const [first, second] = await Promise.all([
            service.data(DOMAIN),
            service.data(DOMAIN),
        ]);

        expect(markOf(first)).toBe(1);
        expect(first.version).toBe(versionOf('tok-1'));
        expect(markOf(second)).toBe(1);
        await settle();
        expect(assemble).toHaveBeenCalledTimes(1);

        fresh.resolve(assembly(2));
        await settle();

        expect(readEntry()).toMatchObject({
            version: versionOf('tok-2'),
            catalog: { contracts: { current: [2] } },
        });
        // следующее открытие — уже новый каталог без ожидания
        const next = await service.data(DOMAIN);
        expect(markOf(next)).toBe(2);
        expect(next.version).toBe(versionOf('tok-2'));
        expect(assemble).toHaveBeenCalledTimes(1);
    });

    it('запись старше 6 ч — сразу отдана, пересобрана в фоне один раз', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        const agedAt = Date.now() - INIT_CATALOG_FRESH_MS - 1000;
        putEntry({
            version: versionOf('tok-1'),
            builtAt: agedAt,
            catalog: catalog(1),
        });
        const fresh = deferred<KonstructorInitAssembly>();
        assemble.mockReturnValue(fresh.promise);

        const [first, second] = await Promise.all([
            service.data(DOMAIN),
            service.data(DOMAIN),
        ]);

        expect(markOf(first)).toBe(1);
        expect(markOf(second)).toBe(1);
        expect(first.version).toBe(versionOf('tok-1'));
        await settle();
        expect(assemble).toHaveBeenCalledTimes(1);

        fresh.resolve(assembly(2));
        await settle();

        const entry = readEntry();
        expect(entry?.builtAt).toBeGreaterThan(agedAt);
        expect(entry && markOf(entry.catalog)).toBe(2);
    });

    it('смена коэффициента НДС рабса делает запись устаревшей', async () => {
        const { memory, assemble, coefficient, service, putEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        putEntry({
            version: versionOf('tok-1', 1.22),
            builtAt: Date.now(),
            catalog: catalog(1),
        });
        coefficient.mockResolvedValue(1.2);
        assemble.mockResolvedValue(assembly(2));

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(1);
        expect(assemble).toHaveBeenCalledTimes(1);
        await expect(service.version()).resolves.toBe(versionOf('tok-1', 1.2));
    });

    it('одновременные промахи одного домена ждут одну сборку', async () => {
        const { assemble, service } = setup();
        const build = deferred<KonstructorInitAssembly>();
        assemble.mockReturnValue(build.promise);

        const running = Promise.all([
            service.data(DOMAIN),
            service.data(DOMAIN),
            service.data(DOMAIN),
        ]);
        await settle();
        build.resolve(assembly(1));
        const responses = await running;

        expect(assemble).toHaveBeenCalledTimes(1);
        expect(responses.map(markOf)).toEqual([1, 1, 1]);
    });

    it('неполная сборка отдаётся, в кэш не кладётся', async () => {
        const { memory, assemble, service, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        assemble.mockResolvedValue(assembly(1, false));

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(1);
        expect(readEntry()).toBeUndefined();
    });

    it('неполная фоновая пересборка не затирает старую запись', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry({
            version: versionOf('tok-1'),
            builtAt: Date.now(),
            catalog: catalog(1),
        });
        assemble.mockResolvedValue(assembly(2, false));

        await service.data(DOMAIN);
        await settle();

        expect(readEntry()).toMatchObject({ version: versionOf('tok-1') });
    });

    it('версия сменилась во время сборки — в кэш не кладётся', async () => {
        const { memory, assemble, service, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        assemble.mockImplementation(() => {
            // правка в админке, пока шла сборка
            memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
            return Promise.resolve(assembly(1));
        });

        const response = await service.data(DOMAIN);
        await settle();

        // версия ответа — та, с которой сборка началась: фронт её перепроверит
        expect(response.version).toBe(versionOf('tok-1'));
        expect(readEntry()).toBeUndefined();
    });

    it('фоновая пересборка упала — ошибка только в лог, ответ уже отдан', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        const warn = jest.spyOn(Logger.prototype, 'warn');
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry({
            version: versionOf('tok-1'),
            builtAt: Date.now(),
            catalog: catalog(1),
        });
        assemble.mockRejectedValue(new Error('база недоступна'));

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(1);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('база недоступна'),
        );
        expect(readEntry()).toMatchObject({ version: versionOf('tok-1') });
    });

    it('сборка в запросе упала — ошибка уходит наверх, как раньше', async () => {
        const { assemble, service } = setup();
        assemble.mockRejectedValue(new Error('Portal not found'));

        await expect(service.data(DOMAIN)).rejects.toThrow('Portal not found');
    });

    it('битая запись в Redis — как будто записи нет', async () => {
        const { memory, assemble, service } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        memory.store.set(KEY, JSON.stringify({ version: versionOf('tok-1') }));
        assemble.mockResolvedValue(assembly(3));

        const response = await service.data(DOMAIN);

        expect(markOf(response)).toBe(3);
        expect(assemble).toHaveBeenCalledTimes(1);
    });
});

describe('init/data: Redis недоступен — сборка из базы', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const redisWith = (client: Record<string, unknown>): RedisService =>
        ({ getClient: () => client }) as unknown as RedisService;

    it('Redis бросает — каталог из базы, version: null', async () => {
        const failing = () => Promise.reject(new Error('ECONNREFUSED'));
        const { assemble, service } = setup(
            redisWith({ status: 'ready', get: failing, set: failing }),
        );
        assemble.mockResolvedValue(assembly(1));

        const response = await service.data(DOMAIN);

        expect(markOf(response)).toBe(1);
        expect(response.version).toBeNull();
        await expect(service.version()).resolves.toBeNull();
    });

    it('Redis висит — по таймауту каталог из базы, version: null', async () => {
        const hanging = () => new Promise(() => undefined);
        const { assemble, service } = setup(
            redisWith({ status: 'ready', get: hanging, set: hanging }),
        );
        assemble.mockResolvedValue(assembly(1));

        const startedAt = Date.now();
        const response = await service.data(DOMAIN);

        expect(markOf(response)).toBe(1);
        expect(response.version).toBeNull();
        expect(Date.now() - startedAt).toBeLessThan(3000);
    });

    it('клиент переподключается — в Redis не ходим вовсе', async () => {
        const get = jest.fn();
        const { assemble, service } = setup(
            redisWith({ status: 'reconnecting', get, set: get }),
        );
        assemble.mockResolvedValue(assembly(1));

        const response = await service.data(DOMAIN);

        expect(response.version).toBeNull();
        expect(get).not.toHaveBeenCalled();
    });
});
