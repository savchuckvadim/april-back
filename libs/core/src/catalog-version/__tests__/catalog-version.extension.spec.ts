import { Logger } from '@nestjs/common';
import { Prisma, PrismaClient } from 'generated/prisma';
import {
    CATALOG_VERSION_KEY,
    CATALOG_VERSION_TTL_SEC,
    registerCatalogVersionRedis,
    type CatalogVersionRedis,
} from '../catalog-version';
import {
    afterCatalogWrite,
    CATALOG_VERSION_MODELS,
    catalogVersionExtension,
} from '../catalog-version.extension';

/**
 * Prisma-расширение версии каталога: запись в таблицу каталога после успеха
 * поднимает версию; чтение, сырой SQL и чужие таблицы версию не трогают; ни
 * сбой записи, ни сбой Redis не меняют того, что видит вызывающий.
 *
 * Проверка идёт через настоящий `$extends`: под расширением стоит
 * расширение-«движок», которое отвечает вместо базы. Prisma вызывает
 * расширения в порядке подключения, поэтому до базы запрос не доходит и
 * движок Prisma не запускается. Интерактивную `$transaction` так проверить
 * нельзя: она открывает транзакцию в движке ещё до первого запроса.
 */

const flush = () => new Promise(resolve => setImmediate(resolve));

/** Что «движок» получил: операция и модель каждого дошедшего до него запроса */
interface EngineCall {
    model?: string;
    operation: string;
}

const makeClient = (fail?: Error) => {
    const calls: EngineCall[] = [];
    const engine = Prisma.defineExtension({
        name: 'test-engine',
        query: {
            $allOperations({ model, operation }) {
                calls.push({ model, operation });
                if (fail) return Promise.reject(fail);
                return Promise.resolve(
                    operation.startsWith('find') ? [] : { id: BigInt(1) },
                );
            },
        },
    });
    // адрес недостижим: если запрос дойдёт до движка, тест упадёт
    const base = new PrismaClient({
        datasourceUrl: 'mysql://test:test@127.0.0.1:1/none',
    });
    const client = base.$extends(catalogVersionExtension).$extends(engine);
    return { client, calls };
};

describe('catalog-version: Prisma-расширение', () => {
    const set = jest.fn();

    beforeEach(() => {
        set.mockReset().mockResolvedValue('OK');
        registerCatalogVersionRedis(
            () => ({ set, status: 'ready' }) as unknown as CatalogVersionRedis,
        );
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => {
        registerCatalogVersionRedis(null);
        jest.restoreAllMocks();
    });

    it('запись Infoblock через клиент Prisma поднимает версию после успеха', async () => {
        const { client, calls } = makeClient();

        const created = await client.infoblock.create({ data: {} as never });

        expect(created).toEqual({ id: BigInt(1) });
        expect(calls).toEqual([{ model: 'Infoblock', operation: 'create' }]);
        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith(
            CATALOG_VERSION_KEY,
            expect.any(String),
            'EX',
            CATALOG_VERSION_TTL_SEC,
        );
    });

    it.each([
        ['garant_prof_prices.createMany', 'createMany'],
        ['portal_region.upsert', 'upsert'],
        ['infoblock_package.deleteMany', 'deleteMany'],
        ['bitrixfield_items.updateMany', 'updateMany'],
        ['complects.delete', 'delete'],
        ['regions.update', 'update'],
    ])('%s — подъём', async (_name, operation) => {
        const { client } = makeClient();
        const args = { data: {}, where: {}, create: {}, update: {} } as never;

        switch (operation) {
            case 'createMany':
                await client.garant_prof_prices.createMany(args);
                break;
            case 'upsert':
                await client.portal_region.upsert(args);
                break;
            case 'deleteMany':
                await client.infoblock_package.deleteMany(args);
                break;
            case 'updateMany':
                await client.bitrixfield_items.updateMany(args);
                break;
            case 'delete':
                await client.complects.delete(args);
                break;
            default:
                await client.regions.update(args);
        }

        expect(set).toHaveBeenCalledTimes(1);
    });

    it('чтение модели каталога, сырой SQL и чужая модель версию не трогают', async () => {
        const { client, calls } = makeClient();

        await client.complects.findMany();
        await client.infoblock.count();
        await client.$executeRaw`UPDATE infoblocks SET name = name`;
        await client.bxDocumentDeal.update({
            where: { id: BigInt(1) },
            data: {},
        });

        expect(calls.map(call => call.operation)).toEqual([
            'findMany',
            'count',
            '$executeRaw',
            'update',
        ]);
        expect(set).not.toHaveBeenCalled();
    });

    it('запись упала — ошибка уходит вызывающему, версия не поднимается', async () => {
        const { client } = makeClient(new Error('Deadlock'));

        await expect(
            client.regions.update({ where: { id: BigInt(1) }, data: {} }),
        ).rejects.toThrow('Deadlock');
        expect(set).not.toHaveBeenCalled();
    });

    it('Redis упал — запись успешна, отказ Redis подхвачен обработчиком', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn');
        // ответ Redis — thenable: видно, что на отказ повешен обработчик
        const handlers: unknown[] = [];
        set.mockImplementation(() => ({
            then: (_ok: unknown, onRejected?: (reason: unknown) => void) => {
                handlers.push(onRejected);
                onRejected?.(new Error('ECONNREFUSED'));
            },
        }));
        const { client } = makeClient();

        await expect(
            client.supplies.update({ where: { id: BigInt(5) }, data: {} }),
        ).resolves.toEqual({ id: BigInt(1) });
        await flush();

        expect(set).toHaveBeenCalledTimes(1);
        expect(handlers).toEqual([expect.any(Function)]);
        // отказ дошёл до catch подъёма: предупреждение с текстом ошибки
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('ECONNREFUSED'),
        );
    });

    it('Redis не зарегистрирован (приложение без Redis) — запись как обычно', async () => {
        registerCatalogVersionRedis(null);
        const { client } = makeClient();

        await expect(
            client.contracts.create({ data: {} as never }),
        ).resolves.toEqual({ id: BigInt(1) });
        expect(set).not.toHaveBeenCalled();
    });

    it('afterCatalogWrite: чужая модель — тот же промис без обработчика', async () => {
        const pending = Promise.resolve(1);
        expect(afterCatalogWrite('BxDocumentDeal', pending)).toBe(pending);

        const wrapped = afterCatalogWrite('complects', pending);
        expect(wrapped).not.toBe(pending);
        await expect(wrapped).resolves.toBe(1);
        expect(set).toHaveBeenCalledTimes(1);
    });

    it('все модели каталога есть в схеме Prisma', () => {
        const models = new Set<string>(Object.values(Prisma.ModelName));
        for (const model of CATALOG_VERSION_MODELS) {
            expect(models.has(model)).toBe(true);
        }
    });
});
