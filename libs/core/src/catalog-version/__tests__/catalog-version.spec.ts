import { Logger } from '@nestjs/common';
import {
    bumpCatalogVersion,
    CATALOG_VERSION_KEY,
    CATALOG_VERSION_REBUMP_MS,
    CATALOG_VERSION_TTL_SEC,
    CATALOG_REDIS_READONLY_PAUSE_MS,
    CATALOG_VERSION_BUMP_MIN_INTERVAL_MS,
    CATALOG_VERSION_RETRY_LIMIT,
    catalogRedisWritesPaused,
    readCatalogVersion,
    registerCatalogVersionRedis,
    unregisterCatalogVersionRedis,
    type CatalogVersionRedis,
} from '../catalog-version';

/**
 * Версия каталога: случайный токен в Redis. Подъём не ждёт Redis и не
 * бросает, повторяется через паузу (запись в транзакции поднимает версию до
 * коммита); чтение создаёт токен, если ключа нет, и отдаёт null при любой
 * беде с Redis.
 */

interface FakeRedis {
    client: CatalogVersionRedis;
    store: Map<string, string>;
    set: jest.Mock;
    get: jest.Mock;
    state: { status: string };
}

const fakeRedis = (): FakeRedis => {
    const store = new Map<string, string>();
    const state = { status: 'ready' };
    const get = jest.fn((key: string) =>
        Promise.resolve(store.get(key) ?? null),
    );
    const set = jest.fn(
        (key: string, value: string, ...rest: (string | number)[]) => {
            if (rest.includes('NX') && store.has(key)) {
                return Promise.resolve(null);
            }
            store.set(key, value);
            return Promise.resolve('OK');
        },
    );
    const client = {
        get,
        set,
        get status() {
            return state.status;
        },
    } as unknown as CatalogVersionRedis;
    return { client, store, set, get, state };
};

describe('версия каталога: чтение', () => {
    it('ключа нет — ставит новый токен (SET NX со сроком) и отдаёт его', async () => {
        const redis = fakeRedis();

        const token = await readCatalogVersion(redis.client);

        expect(token).toEqual(expect.any(String));
        expect(redis.store.get(CATALOG_VERSION_KEY)).toBe(token);
        expect(redis.set).toHaveBeenCalledWith(
            CATALOG_VERSION_KEY,
            token,
            'EX',
            CATALOG_VERSION_TTL_SEC,
            'NX',
        );
    });

    it('ключ есть — отдаёт его без записи', async () => {
        const redis = fakeRedis();
        redis.store.set(CATALOG_VERSION_KEY, 'tok-1');

        await expect(readCatalogVersion(redis.client)).resolves.toBe('tok-1');
        expect(redis.set).not.toHaveBeenCalled();
    });

    it('ключ успел поставить другой читатель — берётся его токен', async () => {
        const redis = fakeRedis();
        redis.get
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce('tok-other');
        redis.set.mockResolvedValueOnce(null);

        await expect(readCatalogVersion(redis.client)).resolves.toBe(
            'tok-other',
        );
    });

    it('токены случайные: после потери данных Redis прежний не повторится', async () => {
        const first = fakeRedis();
        const second = fakeRedis();

        const a = await readCatalogVersion(first.client);
        const b = await readCatalogVersion(second.client);

        expect(a).not.toBe(b);
    });

    it('нет клиента или он переподключается — null без команд Redis', async () => {
        const redis = fakeRedis();
        redis.state.status = 'reconnecting';

        await expect(readCatalogVersion(undefined)).resolves.toBeNull();
        await expect(readCatalogVersion(redis.client)).resolves.toBeNull();
        expect(redis.get).not.toHaveBeenCalled();
    });

    it('Redis ответил ошибкой — null', async () => {
        const redis = fakeRedis();
        redis.get.mockRejectedValue(new Error('READONLY'));

        await expect(readCatalogVersion(redis.client)).resolves.toBeNull();
    });

    it('Redis не ответил вовремя — null по таймауту', async () => {
        const redis = fakeRedis();
        redis.get.mockReturnValue(new Promise(() => undefined));

        await expect(readCatalogVersion(redis.client, 20)).resolves.toBeNull();
    });
});

describe('версия каталога: подъём', () => {
    let redis: FakeRedis;

    beforeEach(() => {
        jest.useFakeTimers();
        redis = fakeRedis();
        registerCatalogVersionRedis(() => redis.client);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => {
        registerCatalogVersionRedis(null);
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('новый токен сразу и ещё раз через паузу', async () => {
        redis.store.set(CATALOG_VERSION_KEY, 'tok-old');

        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);
        const immediate = redis.store.get(CATALOG_VERSION_KEY);
        expect(immediate).not.toBe('tok-old');
        expect(redis.set).toHaveBeenCalledTimes(1);
        expect(redis.set).toHaveBeenCalledWith(
            CATALOG_VERSION_KEY,
            immediate,
            'EX',
            CATALOG_VERSION_TTL_SEC,
        );

        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS);
        expect(redis.set).toHaveBeenCalledTimes(2);
        expect(redis.store.get(CATALOG_VERSION_KEY)).not.toBe(immediate);
    });

    it('повтор откладывается каждой новой записью: долгий импорт — один повтор в конце', async () => {
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS - 1000);
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS - 1000);
        // две записи — два немедленных подъёма, повтор ещё не наступил
        expect(redis.set).toHaveBeenCalledTimes(2);

        await jest.advanceTimersByTimeAsync(1000);
        expect(redis.set).toHaveBeenCalledTimes(3);

        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS * 3);
        expect(redis.set).toHaveBeenCalledTimes(3);
    });

    it('Redis не принял повтор — повторяет по таймеру, пока не примет', async () => {
        redis.set.mockRejectedValue(new Error('connection lost'));

        expect(() => bumpCatalogVersion()).not.toThrow();
        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS * 3);
        // немедленный и три повтора
        expect(redis.set).toHaveBeenCalledTimes(4);

        redis.set.mockResolvedValue('OK');
        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS * 3);
        // приняли с пятой попытки, дальше тишина
        expect(redis.set).toHaveBeenCalledTimes(5);
    });

    it('клиент бросает синхронно — подъём молчит', async () => {
        registerCatalogVersionRedis(() => {
            throw new Error('client not created');
        });

        expect(() => bumpCatalogVersion()).not.toThrow();
        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS);
    });

    it('без зарегистрированного Redis — ничего не делает', async () => {
        registerCatalogVersionRedis(null);

        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS * 2);

        expect(redis.set).not.toHaveBeenCalled();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('немедленный подъём не чаще раза в 100 мс: пачка записей — один SET и повтор', async () => {
        for (let write = 0; write < 50; write += 1) {
            bumpCatalogVersion();
            await jest.advanceTimersByTimeAsync(1);
        }
        expect(redis.set).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(
            CATALOG_VERSION_BUMP_MIN_INTERVAL_MS,
        );
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);
        expect(redis.set).toHaveBeenCalledTimes(2);

        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS);
        expect(redis.set).toHaveBeenCalledTimes(3);
    });

    it('READONLY: пауза не с нуля, отброшенные подъёмы — ровно один по её окончании', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn');
        const debug = jest
            .spyOn(Logger.prototype, 'debug')
            .mockImplementation(() => undefined);
        const readonly = new Error(
            "READONLY You can't write against a read only replica.",
        );
        // часы ушли вперёд, до паузы обычные подъёмы проходят
        await jest.advanceTimersByTimeAsync(7_321);
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS);
        expect(redis.set).toHaveBeenCalledTimes(2);

        // Redis стал репликой: подъём не принят, с этой минуты пауза
        redis.set.mockRejectedValue(readonly);
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);
        expect(redis.set).toHaveBeenCalledTimes(3);
        expect(catalogRedisWritesPaused()).toBe(true);
        expect(warn).toHaveBeenCalledTimes(1);

        // правки на паузе: в Redis ничего не уходит, повторы не крутятся
        await jest.advanceTimersByTimeAsync(3 * 60_000);
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(redis.set).toHaveBeenCalledTimes(3);

        // реплику повысили до главного: по окончании паузы — ровно один подъём
        redis.set.mockResolvedValue('OK');
        await jest.advanceTimersByTimeAsync(
            CATALOG_REDIS_READONLY_PAUSE_MS - 4 * 60_000 - 1,
        );
        expect(redis.set).toHaveBeenCalledTimes(3);
        await jest.advanceTimersByTimeAsync(1);
        expect(catalogRedisWritesPaused()).toBe(false);
        expect(redis.set).toHaveBeenCalledTimes(4);
        await jest.advanceTimersByTimeAsync(
            CATALOG_REDIS_READONLY_PAUSE_MS * 2,
        );
        expect(redis.set).toHaveBeenCalledTimes(4);

        // снова READONLY (постоянное зеркало): предупреждение уже было — debug
        redis.set.mockRejectedValue(readonly);
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(debug).toHaveBeenCalledWith(
            expect.stringContaining('только для чтения'),
        );
    });

    it('READONLY на одном подъёме: повтор через 4 с отброшен, по окончании паузы — один подъём', async () => {
        redis.set.mockRejectedValueOnce(
            new Error("READONLY You can't write against a read only replica."),
        );
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);
        // повтор через 4 с пришёлся на паузу и отмечен отброшенным: один подъём
        await jest.advanceTimersByTimeAsync(CATALOG_REDIS_READONLY_PAUSE_MS);
        expect(redis.set).toHaveBeenCalledTimes(2);

        // ключа нет, запись не на паузе — токен ставится как обычно
        redis.store.delete(CATALOG_VERSION_KEY);
        await expect(readCatalogVersion(redis.client)).resolves.toEqual(
            expect.any(String),
        );
    });

    it('ключа нет, запись на паузе — новый токен не ставится', async () => {
        redis.set.mockRejectedValue(
            new Error("READONLY You can't write against a read only replica."),
        );
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);

        await expect(readCatalogVersion(redis.client)).resolves.toBeNull();
        expect(redis.set).toHaveBeenCalledTimes(1);
    });

    it('запас повторов строго больше паузы записи', () => {
        expect(
            CATALOG_VERSION_RETRY_LIMIT * CATALOG_VERSION_REBUMP_MS,
        ).toBeGreaterThan(CATALOG_REDIS_READONLY_PAUSE_MS);
    });

    it('снятие клиента при закрытии: отложенный повтор не стучится, чужой клиент не снимается', async () => {
        const own = () => redis.client;
        registerCatalogVersionRedis(own);

        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);
        expect(jest.getTimerCount()).toBe(1);

        unregisterCatalogVersionRedis(() => redis.client);
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);
        // другой источник наш клиент не снял: повтор по-прежнему запланирован
        expect(jest.getTimerCount()).toBe(1);

        unregisterCatalogVersionRedis(own);
        expect(jest.getTimerCount()).toBe(0);
        const before = redis.set.mock.calls.length;
        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS * 3);
        bumpCatalogVersion();
        expect(redis.set).toHaveBeenCalledTimes(before);
    });
});
