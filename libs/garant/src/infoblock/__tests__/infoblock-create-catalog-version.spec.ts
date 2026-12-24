import { Logger } from '@nestjs/common';
import {
    CATALOG_VERSION_KEY,
    registerCatalogVersionRedis,
    type CatalogVersionRedis,
} from '@lib/core/catalog-version';
import { InfoblockEntity } from '../infoblock.entity';
import { InfoblockPrismaRepository } from '../infoblock.prisma.repository';

/**
 * Новый инфоблок вставляется сырым SQL (в таблице есть колонка, которой нет
 * в схеме Prisma). Prisma-расширение версии каталога сырой SQL не видит,
 * поэтому create поднимает версию сам — иначе блок дошёл бы до конструктора
 * только по сроку кэша.
 */
describe('InfoblockPrismaRepository.create: версия каталога', () => {
    const set = jest.fn();

    const makeRepository = (executeRaw: jest.Mock) => {
        const prisma = {
            $executeRaw: executeRaw,
            infoblock: {
                count: jest.fn().mockResolvedValue(0),
                findFirst: jest.fn().mockResolvedValue({ id: BigInt(77) }),
                update: jest.fn().mockResolvedValue({}),
            },
        };
        const repository = new InfoblockPrismaRepository(prisma as never);
        jest.spyOn(repository, 'findById').mockResolvedValue({
            id: 77,
        } as unknown as InfoblockEntity);
        return repository;
    };

    const draft: Partial<InfoblockEntity> = {
        number: 1,
        name: 'Новый блок',
        weight: '1',
        code: 'new-block',
        group_id: '3',
        isLa: false,
        isFree: false,
        isShowing: true,
        isSet: false,
    } as unknown as Partial<InfoblockEntity>;

    beforeEach(() => {
        set.mockReset().mockResolvedValue('OK');
        registerCatalogVersionRedis(
            () => ({ set, status: 'ready' }) as unknown as CatalogVersionRedis,
        );
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => {
        registerCatalogVersionRedis(null);
        jest.restoreAllMocks();
    });

    it('после вставки сырым SQL поднимает версию', async () => {
        const executeRaw = jest.fn().mockResolvedValue(1);
        const repository = makeRepository(executeRaw);

        await repository.create(draft);

        expect(executeRaw).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith(
            CATALOG_VERSION_KEY,
            expect.any(String),
            'EX',
            expect.any(Number),
        );
    });

    it('вставка упала — версия не поднимается', async () => {
        const executeRaw = jest
            .fn()
            .mockRejectedValue(new Error('Duplicate entry'));
        const repository = makeRepository(executeRaw);

        await expect(repository.create(draft)).rejects.toThrow(
            'Duplicate entry',
        );
        expect(set).not.toHaveBeenCalled();
    });
});
