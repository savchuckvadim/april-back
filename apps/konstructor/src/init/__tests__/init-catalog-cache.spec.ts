import { Logger } from '@nestjs/common';
import {
    CATALOG_REDIS_READONLY_PAUSE_MS,
    CATALOG_VERSION_KEY,
    registerCatalogVersionRedis,
} from '@lib/core/catalog-version';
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
    INIT_CATALOG_STORE_FAILED_REFRESH_MS,
    initCatalogCacheKey,
    initCatalogMetaKey,
    type InitCatalogCacheEntry,
} from '../lib/init-catalog-cache';
import {
    composeInitCatalogSource,
    initCatalogContentVersion,
} from '../lib/init-catalog-version';
import { InitCatalogCacheService } from '../services/init-catalog-cache.service';

/**
 * Кэш каталога init/data — stale-while-revalidate: свежая запись отдаётся
 * как есть; устаревшая (другой источник или старше 6 ч) отдаётся сразу, а
 * каталог пересобирается в фоне; записи нет — сборка в запросе. Версия для
 * фронта — отпечаток содержимого; init/version отдаёт версию записи и сам
 * каталог не собирает. В кэш попадает только полная сборка, источник
 * которой не сменился за время сборки. Любая беда с Redis — сборка из базы.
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

const sourceOf = (token: string, vat: number = VAT): string =>
    composeInitCatalogSource(token, vat);

/** Версия, которую получит фронт за каталог с этой меткой */
const versionOf = (mark: number): string =>
    initCatalogContentVersion(JSON.stringify(catalog(mark)));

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
    /** Запись кэша: каталог с меткой, собранный при источнике token */
    const putEntry = (
        mark: number,
        token: string,
        builtAt: number = Date.now() - 1000,
        version: string = versionOf(mark),
    ) => {
        const entry: InitCatalogCacheEntry = {
            version,
            source: sourceOf(token),
            builtAt,
            catalog: catalog(mark),
        };
        memory.store.set(KEY, JSON.stringify(entry));
    };
    const readEntry = (): InitCatalogCacheEntry | undefined => {
        const raw = memory.store.get(KEY);
        return raw ? (JSON.parse(raw) as InitCatalogCacheEntry) : undefined;
    };
    return { memory, assemble, coefficient, service, putEntry, readEntry };
};

describe('init/data: кэш каталога', () => {
    beforeEach(() => {
        registerCatalogVersionRedis(null);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => {
        registerCatalogVersionRedis(null);
        jest.restoreAllMocks();
    });

    it('записи нет — сборка в запросе, запись кладётся с отпечатком содержимого', async () => {
        const { memory, assemble, service, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        assemble.mockResolvedValue(assembly(1));

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(1);
        expect(response.version).toBe(versionOf(1));
        expect(assemble).toHaveBeenCalledTimes(1);
        expect(assemble).toHaveBeenCalledWith(DOMAIN);
        expect(readEntry()).toMatchObject({
            version: versionOf(1),
            source: sourceOf('tok-1'),
            catalog: { contracts: { current: [1] } },
        });
        expect(memory.ttlByKey.get(KEY)).toBe(INIT_CATALOG_CACHE_TTL_SEC);
    });

    it('отпечаток содержимого: тот же каталог — та же версия, другой — новая', () => {
        expect(versionOf(1)).toBe(versionOf(1));
        expect(versionOf(1)).not.toBe(versionOf(2));
        expect(versionOf(1)).toMatch(/^c1\.[0-9a-f]{16}$/);
    });

    it('init/data и init/version при одной записи дают одну строку', async () => {
        const { memory, assemble, service } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        assemble.mockResolvedValue(assembly(1));

        const response = await service.data(DOMAIN);
        await settle();

        await expect(service.version(DOMAIN)).resolves.toBe(response.version);
    });

    it('init/version без записи — null, каталог синхронно не собирается', async () => {
        const { memory, assemble, service } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');

        await expect(service.version(DOMAIN)).resolves.toBeNull();
        await settle();
        expect(assemble).not.toHaveBeenCalled();
    });

    it('init/version на устаревшей записи — её версия и одна фоновая пересборка', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry(1, 'tok-1');
        const fresh = deferred<KonstructorInitAssembly>();
        assemble.mockReturnValue(fresh.promise);

        const [first, second] = await Promise.all([
            service.version(DOMAIN),
            service.version(DOMAIN),
        ]);
        expect(first).toBe(versionOf(1));
        expect(second).toBe(versionOf(1));
        await settle();
        expect(assemble).toHaveBeenCalledTimes(1);

        fresh.resolve(assembly(2));
        await settle();
        expect(readEntry()?.version).toBe(versionOf(2));
        await expect(service.version(DOMAIN)).resolves.toBe(versionOf(2));
    });

    it('свежая запись с текущим источником — отдаётся без сборки', async () => {
        const { memory, assemble, service, putEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        putEntry(7, 'tok-1');

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(7);
        expect(response.version).toBe(versionOf(7));
        expect(assemble).not.toHaveBeenCalled();
    });

    it('источник сменился — сразу отдана старая запись, фоновая пересборка запущена один раз', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry(1, 'tok-1');
        const fresh = deferred<KonstructorInitAssembly>();
        assemble.mockReturnValue(fresh.promise);

        // два открытия подряд, пока пересборка в пути
        const [first, second] = await Promise.all([
            service.data(DOMAIN),
            service.data(DOMAIN),
        ]);

        expect(markOf(first)).toBe(1);
        expect(first.version).toBe(versionOf(1));
        expect(markOf(second)).toBe(1);
        await settle();
        expect(assemble).toHaveBeenCalledTimes(1);

        fresh.resolve(assembly(2));
        await settle();

        expect(readEntry()).toMatchObject({
            version: versionOf(2),
            source: sourceOf('tok-2'),
            catalog: { contracts: { current: [2] } },
        });
        // следующее открытие — уже новый каталог без ожидания
        const next = await service.data(DOMAIN);
        expect(markOf(next)).toBe(2);
        expect(next.version).toBe(versionOf(2));
        expect(assemble).toHaveBeenCalledTimes(1);
    });

    it('пересборка с тем же содержимым оставляет ту же версию: фронт не перекачивает', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry(1, 'tok-1');
        assemble.mockResolvedValue(assembly(1));

        await service.data(DOMAIN);
        await settle();

        expect(assemble).toHaveBeenCalledTimes(1);
        expect(readEntry()).toMatchObject({
            version: versionOf(1),
            source: sourceOf('tok-2'),
        });
    });

    it('запись старше 6 ч — сразу отдана, пересобрана в фоне; новое содержимое даёт новую версию', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        // правка мимо Prisma: токен не менялся, содержимое в базе другое
        const agedAt = Date.now() - INIT_CATALOG_FRESH_MS - 1000;
        putEntry(1, 'tok-1', agedAt);
        const fresh = deferred<KonstructorInitAssembly>();
        assemble.mockReturnValue(fresh.promise);

        const [first, second] = await Promise.all([
            service.data(DOMAIN),
            service.data(DOMAIN),
        ]);

        expect(markOf(first)).toBe(1);
        expect(markOf(second)).toBe(1);
        expect(first.version).toBe(versionOf(1));
        await settle();
        expect(assemble).toHaveBeenCalledTimes(1);

        fresh.resolve(assembly(2));
        await settle();

        const entry = readEntry();
        expect(entry?.builtAt).toBeGreaterThan(agedAt);
        expect(entry && markOf(entry.catalog)).toBe(2);
        await expect(service.version(DOMAIN)).resolves.toBe(versionOf(2));
    });

    it('смена коэффициента НДС рабса делает запись устаревшей', async () => {
        const { memory, assemble, coefficient, service, putEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        putEntry(1, 'tok-1', Date.now());
        coefficient.mockResolvedValue(1.2);
        assemble.mockResolvedValue(assembly(2));

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(1);
        expect(assemble).toHaveBeenCalledTimes(1);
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

    it('неполная сборка отдаётся с version: null, в кэш не кладётся', async () => {
        const { memory, assemble, service, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        assemble.mockResolvedValue(assembly(1, false));

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(1);
        expect(response.version).toBeNull();
        expect(readEntry()).toBeUndefined();
    });

    it('неполная фоновая пересборка не затирает старую запись', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry(1, 'tok-1');
        assemble.mockResolvedValue(assembly(2, false));

        await service.data(DOMAIN);
        await settle();

        expect(readEntry()).toMatchObject({ version: versionOf(1) });
    });

    it('источник сменился во время сборки — в кэш не кладётся', async () => {
        const { memory, assemble, service, readEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        assemble.mockImplementation(() => {
            // правка в админке, пока шла сборка
            memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
            return Promise.resolve(assembly(1));
        });

        const response = await service.data(DOMAIN);
        await settle();

        expect(response.version).toBe(versionOf(1));
        expect(readEntry()).toBeUndefined();
    });

    it('источник при сборке в запросе не читается второй раз в начале сборки', async () => {
        const { memory, assemble, coefficient, service } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        assemble.mockResolvedValue(assembly(1));

        await service.data(DOMAIN);

        // до сборки (вместе с записью) и после неё
        expect(coefficient).toHaveBeenCalledTimes(2);
    });

    it('фоновая пересборка упала — ошибка только в лог, ответ уже отдан', async () => {
        const { memory, assemble, service, putEntry, readEntry } = setup();
        const warn = jest.spyOn(Logger.prototype, 'warn');
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry(1, 'tok-1');
        assemble.mockRejectedValue(new Error('база недоступна'));

        const response = await service.data(DOMAIN);
        await settle();

        expect(markOf(response)).toBe(1);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('база недоступна'),
        );
        expect(readEntry()).toMatchObject({ version: versionOf(1) });
    });

    it('сборка в запросе упала — ошибка уходит наверх, как раньше', async () => {
        const { assemble, service } = setup();
        assemble.mockRejectedValue(new Error('Portal not found'));

        await expect(service.data(DOMAIN)).rejects.toThrow('Portal not found');
    });

    it('запись прошлой формы (без источника) — как будто записи нет', async () => {
        const { memory, assemble, service } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        memory.store.set(
            KEY,
            JSON.stringify({
                version: 'old',
                builtAt: Date.now(),
                catalog: catalog(1),
            }),
        );
        assemble.mockResolvedValue(assembly(3));

        const response = await service.data(DOMAIN);

        expect(markOf(response)).toBe(3);
        expect(assemble).toHaveBeenCalledTimes(1);
    });
});

describe('init/version: мета записи', () => {
    beforeEach(() => {
        registerCatalogVersionRedis(null);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => {
        registerCatalogVersionRedis(null);
        jest.restoreAllMocks();
    });

    it('рядом с записью кладётся мета; init/version читает только её', async () => {
        const { memory, assemble, service } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        assemble.mockResolvedValue(assembly(1));

        await service.data(DOMAIN);
        await settle();

        const raw = memory.store.get(initCatalogMetaKey(DOMAIN));
        expect(raw && JSON.parse(raw)).toEqual({
            version: versionOf(1),
            source: sourceOf('tok-1'),
            builtAt: expect.any(Number),
        });
        expect(memory.ttlByKey.get(initCatalogMetaKey(DOMAIN))).toBe(
            INIT_CATALOG_CACHE_TTL_SEC,
        );
        // запись каталога пропала (вытеснена) — версия всё равно из меты
        memory.store.delete(KEY);
        await expect(service.version(DOMAIN)).resolves.toBe(versionOf(1));
        expect(assemble).toHaveBeenCalledTimes(1);
    });

    it('запись без меты (прошлый код) — версия берётся из самой записи', async () => {
        const { memory, assemble, service, putEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        putEntry(4, 'tok-1');

        await expect(service.version(DOMAIN)).resolves.toBe(versionOf(4));
        expect(assemble).not.toHaveBeenCalled();
    });

    it('запись каталога не прошла — мета не пишется', async () => {
        const { memory, assemble, service } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-1');
        const client = memory.redis.getClient();
        jest.spyOn(client, 'set').mockRejectedValue(new Error('OOM'));
        assemble.mockResolvedValue(assembly(1));

        await service.data(DOMAIN);
        await settle();

        expect(memory.store.has(initCatalogMetaKey(DOMAIN))).toBe(false);
        await expect(service.version(DOMAIN)).resolves.toBeNull();
    });
});

describe('init/data: запись в Redis не прошла — пересборка сдерживается', () => {
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setImmediate'] });
        registerCatalogVersionRedis(null);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => {
        registerCatalogVersionRedis(null);
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('любая ошибка записи (не только READONLY) — фоновая пересборка домена не чаще раза в 10 мин', async () => {
        const { memory, assemble, service, putEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry(1, 'tok-1');
        const client = memory.redis.getClient();
        const set = jest
            .spyOn(client, 'set')
            .mockRejectedValue(new Error('OOM command not allowed'));
        assemble.mockResolvedValue(assembly(2));

        await service.data(DOMAIN);
        await settle();
        expect(assemble).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledTimes(1);

        // открытия и проверки версии в ближайшие минуты — без пересборок
        await service.data(DOMAIN);
        await service.version(DOMAIN);
        jest.advanceTimersByTime(5 * 60_000);
        await service.data(DOMAIN);
        await settle();
        expect(assemble).toHaveBeenCalledTimes(1);

        // через 10 минут после прошлой — одна новая; запись прошла — сдерживания нет
        set.mockRestore();
        jest.advanceTimersByTime(INIT_CATALOG_STORE_FAILED_REFRESH_MS);
        await service.data(DOMAIN);
        await settle();
        expect(assemble).toHaveBeenCalledTimes(2);
        expect(memory.store.has(initCatalogMetaKey(DOMAIN))).toBe(true);
    });
});

describe('init/data: Redis только для чтения (зеркало)', () => {
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setImmediate'] });
        registerCatalogVersionRedis(null);
    });

    afterEach(() => {
        registerCatalogVersionRedis(null);
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('READONLY — один warn, запись приостановлена, пересборка устаревшей записи не чаще раза в 10 мин', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { memory, assemble, service, putEntry } = setup();
        memory.store.set(CATALOG_VERSION_KEY, 'tok-2');
        putEntry(1, 'tok-1');
        const client = memory.redis.getClient();
        const set = jest
            .spyOn(client, 'set')
            .mockRejectedValue(
                new Error(
                    "READONLY You can't write against a read only replica.",
                ),
            );
        assemble.mockResolvedValue(assembly(2));

        await service.data(DOMAIN);
        await settle();
        expect(assemble).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledTimes(1);

        // ещё открытия в ту же минуту: пересборок и записей нет
        await service.data(DOMAIN);
        await service.version(DOMAIN);
        await settle();
        expect(assemble).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledTimes(1);
        expect(
            warn.mock.calls.filter(([text]) =>
                String(text).includes('только для чтения'),
            ),
        ).toHaveLength(1);

        // через 10 минут — снова одна пересборка
        jest.advanceTimersByTime(
            Math.max(
                INIT_CATALOG_STORE_FAILED_REFRESH_MS,
                CATALOG_REDIS_READONLY_PAUSE_MS,
            ) + 1000,
        );
        await service.data(DOMAIN);
        await settle();
        expect(assemble).toHaveBeenCalledTimes(2);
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

    it('Redis бросает — каталог из базы с версией содержимого, init/version: null', async () => {
        const failing = () => Promise.reject(new Error('ECONNREFUSED'));
        const { assemble, service } = setup(
            redisWith({ status: 'ready', get: failing, set: failing }),
        );
        assemble.mockResolvedValue(assembly(1));

        const response = await service.data(DOMAIN);

        expect(markOf(response)).toBe(1);
        expect(response.version).toBe(versionOf(1));
        await expect(service.version(DOMAIN)).resolves.toBeNull();
    });

    it('Redis висит — по таймауту каталог из базы', async () => {
        const hanging = () => new Promise(() => undefined);
        const { assemble, service } = setup(
            redisWith({ status: 'ready', get: hanging, set: hanging }),
        );
        assemble.mockResolvedValue(assembly(1));

        const startedAt = Date.now();
        const response = await service.data(DOMAIN);

        expect(markOf(response)).toBe(1);
        expect(Date.now() - startedAt).toBeLessThan(3000);
    });

    it('клиент переподключается — в Redis не ходим вовсе', async () => {
        const get = jest.fn();
        const { assemble, service } = setup(
            redisWith({ status: 'reconnecting', get, set: get }),
        );
        assemble.mockResolvedValue(assembly(1));

        const response = await service.data(DOMAIN);

        expect(markOf(response)).toBe(1);
        await expect(service.version(DOMAIN)).resolves.toBeNull();
        expect(get).not.toHaveBeenCalled();
    });
});
