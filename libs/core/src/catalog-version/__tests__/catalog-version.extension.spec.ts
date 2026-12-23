import { Logger } from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import {
    CATALOG_VERSION_KEY,
    CATALOG_VERSION_TTL_SEC,
    registerCatalogVersionRedis,
    type CatalogVersionRedis,
} from '../catalog-version';
import {
    CATALOG_VERSION_MODELS,
    catalogVersionQuery,
    isCatalogWrite,
} from '../catalog-version.extension';

/**
 * Prisma-расширение версии каталога: запись в таблицу каталога после успеха
 * поднимает версию; чтение и чужие таблицы версию не трогают; ни сбой
 * записи, ни сбой Redis не меняют того, что видит вызывающий.
 */

const flush = () => new Promise(resolve => setImmediate(resolve));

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

    it('запись модели каталога поднимает версию после успеха', async () => {
        const query = jest.fn().mockResolvedValue({ id: 1n });

        const result = await catalogVersionQuery({
            model: Prisma.ModelName.complects,
            operation: 'update',
            args: { where: { id: 1n } },
            query,
        });

        expect(result).toEqual({ id: 1n });
        expect(query).toHaveBeenCalledWith({ where: { id: 1n } });
        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith(
            CATALOG_VERSION_KEY,
            expect.any(String),
            'EX',
            CATALOG_VERSION_TTL_SEC,
        );
    });

    it.each([
        ['Infoblock', 'create'],
        ['garant_prof_prices', 'createMany'],
        ['portal_region', 'upsert'],
        ['infoblock_package', 'deleteMany'],
        ['bitrixfield_items', 'updateMany'],
    ])('%s.%s — подъём', async (model, operation) => {
        await catalogVersionQuery({
            model,
            operation,
            args: {},
            query: () => Promise.resolve(null),
        });
        expect(set).toHaveBeenCalledTimes(1);
    });

    it('чтение модели каталога версию не трогает', async () => {
        for (const operation of ['findMany', 'findFirst', 'count']) {
            await catalogVersionQuery({
                model: Prisma.ModelName.complects,
                operation,
                args: {},
                query: () => Promise.resolve([]),
            });
        }
        expect(set).not.toHaveBeenCalled();
    });

    it('запись чужой модели и сырой запрос версию не трогают', async () => {
        await catalogVersionQuery({
            model: Prisma.ModelName.BxDocumentDeal,
            operation: 'update',
            args: {},
            query: () => Promise.resolve({}),
        });
        await catalogVersionQuery({
            operation: '$executeRaw',
            args: {},
            query: () => Promise.resolve(1),
        });
        expect(set).not.toHaveBeenCalled();
    });

    it('запись упала — ошибка уходит вызывающему, версия не поднимается', async () => {
        await expect(
            catalogVersionQuery({
                model: Prisma.ModelName.regions,
                operation: 'update',
                args: {},
                query: () => Promise.reject(new Error('Deadlock')),
            }),
        ).rejects.toThrow('Deadlock');
        expect(set).not.toHaveBeenCalled();
    });

    it('Redis упал — запись всё равно успешна', async () => {
        set.mockRejectedValue(new Error('ECONNREFUSED'));

        await expect(
            catalogVersionQuery({
                model: Prisma.ModelName.supplies,
                operation: 'update',
                args: {},
                query: () => Promise.resolve({ id: 5n }),
            }),
        ).resolves.toEqual({ id: 5n });
        await flush();
    });

    it('Redis не зарегистрирован (приложение без Redis) — запись как обычно', async () => {
        registerCatalogVersionRedis(null);

        await expect(
            catalogVersionQuery({
                model: Prisma.ModelName.contracts,
                operation: 'create',
                args: {},
                query: () => Promise.resolve({ id: 2n }),
            }),
        ).resolves.toEqual({ id: 2n });
        expect(set).not.toHaveBeenCalled();
    });

    it('все модели каталога есть в схеме Prisma', () => {
        const models = new Set<string>(Object.values(Prisma.ModelName));
        for (const model of CATALOG_VERSION_MODELS) {
            expect(models.has(model)).toBe(true);
        }
        expect(isCatalogWrite(undefined, 'update')).toBe(false);
    });
});
