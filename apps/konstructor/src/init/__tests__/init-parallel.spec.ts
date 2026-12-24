import { KonstructorInitUseCase } from '../konstructor-init.use-case';
import { InitComplectService } from '../services/init-complect.service';
import { InitServicesService } from '../services/init-services.service';
import { InitRegionService } from '../services/init.region.service';

/**
 * Init: разделы каталога читаются одновременно, а комплекты — один раз на
 * запрос. Раньше девять запросов шли подряд, и самый тяжёлый (комплекты со
 * связями) выполнялся дважды: для самих комплектов и для блока сервисов.
 */

/** Отложенный ответ: тест сам решает, когда «база» ответит */
const deferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => {
        resolve = done;
    });
    return { promise, resolve };
};

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const complectEntity = {
    id: '1',
    code: 'buh',
    name: 'Бухгалтер',
    type: 'prof',
    infoblocks: [],
};

const createUseCase = () => {
    const complectService = { findAll: jest.fn() };
    const packageService = { findAllOrNull: jest.fn().mockResolvedValue([]) };
    const infogroupService = {
        findMany: jest.fn().mockResolvedValue([]),
        findManyWithPackages: jest.fn().mockResolvedValue([]),
    };
    const stages = {
        infoblock: { get: jest.fn().mockResolvedValue([]) },
        region: {
            read: jest.fn().mockResolvedValue({ value: [], complete: true }),
        },
        contract: { findByPortalId: jest.fn().mockResolvedValue([]) },
        supply: { findMany: jest.fn().mockResolvedValue([]) },
        price: { findMany: jest.fn().mockResolvedValue([]) },
        measure: { findMany: jest.fn().mockResolvedValue([]) },
        portalMeasure: { findByPortalId: jest.fn().mockResolvedValue([]) },
    };
    const useCase = new KonstructorInitUseCase(
        // настоящие сервисы комплектов и сервисов: проверяем, что список к ним приходит готовым
        new InitComplectService(complectService as never, {} as never),
        stages.infoblock as never,
        stages.region as never,
        stages.contract as never,
        {
            getPortalByDomain: jest.fn().mockResolvedValue({ id: BigInt(3) }),
        } as never,
        stages.supply as never,
        stages.price as never,
        new InitServicesService(
            complectService as never,
            packageService as never,
            infogroupService as never,
        ),
        stages.measure as never,
        stages.portalMeasure as never,
        complectService as never,
    );
    return { useCase, complectService, packageService, stages };
};

describe('init: сборка каталога', () => {
    it('комплекты читаются один раз на запрос', async () => {
        const { useCase, complectService } = createUseCase();
        complectService.findAll.mockResolvedValue([complectEntity]);

        const result = await useCase.init('portal.bitrix24.ru');

        expect(complectService.findAll).toHaveBeenCalledTimes(1);
        // в ответе код комплекта лежит в поле name
        expect(result.complects.prof.map(complect => complect.name)).toEqual([
            'buh',
        ]);
        expect(result.services).toEqual({
            lt: [],
            ltPackages: [],
            consalting: [],
            star: [],
        });
    });

    it('разделы не ждут друг друга: пока комплекты в пути, остальное уже запрошено', async () => {
        const { useCase, complectService, stages } = createUseCase();
        const complects = deferred<(typeof complectEntity)[]>();
        complectService.findAll.mockReturnValue(complects.promise);

        const running = useCase.init('portal.bitrix24.ru');
        await flush();

        expect(stages.infoblock.get).toHaveBeenCalledTimes(1);
        expect(stages.region.read).toHaveBeenCalledWith(3);
        expect(stages.contract.findByPortalId).toHaveBeenCalledWith(3);
        expect(stages.supply.findMany).toHaveBeenCalledTimes(1);
        expect(stages.price.findMany).toHaveBeenCalledTimes(1);
        expect(stages.measure.findMany).toHaveBeenCalledTimes(1);

        complects.resolve([complectEntity]);
        await expect(running).resolves.toMatchObject({
            complects: { prof: [{ name: 'buh' }], universal: [] },
        });
    });

    it('сбой одного раздела отдаёт ошибку наверх', async () => {
        const { useCase, complectService, stages } = createUseCase();
        complectService.findAll.mockResolvedValue([complectEntity]);
        stages.price.findMany.mockRejectedValue(new Error('база недоступна'));

        await expect(useCase.init('portal.bitrix24.ru')).rejects.toThrow(
            'база недоступна',
        );
    });

    it('сервисы без готового списка читают комплекты сами — как раньше', async () => {
        const complectService = {
            findAll: jest.fn().mockResolvedValue([complectEntity]),
        };
        const service = new InitComplectService(
            complectService as never,
            {} as never,
        );

        const result = await service.get();

        expect(complectService.findAll).toHaveBeenCalledTimes(1);
        expect(result?.prof).toHaveLength(1);
    });
});

/**
 * Признак полноты: кэш каталога кладёт только сборку, где ни один раздел не
 * вернул null. Комплекты, пакеты и регионы на сбое базы приходят null
 * (репозитории гасят ошибку) и уходят пустыми — показать можно, запомнить нельзя.
 */
describe('init: признак полноты сборки', () => {
    it('все разделы прочитались — сборка полная', async () => {
        const { useCase, complectService } = createUseCase();
        complectService.findAll.mockResolvedValue([complectEntity]);

        const { complete, catalog } =
            await useCase.assemble('portal.bitrix24.ru');

        expect(complete).toBe(true);
        expect(catalog.complects.prof).toHaveLength(1);
    });

    it('пустой справочник — тоже полная сборка', async () => {
        const { useCase, complectService } = createUseCase();
        complectService.findAll.mockResolvedValue([]);

        await expect(
            useCase.assemble('portal.bitrix24.ru'),
        ).resolves.toMatchObject({ complete: true });
    });

    it('комплекты не прочитались — разделы пустые, сборка неполная', async () => {
        const { useCase, complectService } = createUseCase();
        complectService.findAll.mockResolvedValue(null);

        const { complete, catalog } =
            await useCase.assemble('portal.bitrix24.ru');

        expect(complete).toBe(false);
        expect(catalog.complects).toEqual({ prof: [], universal: [] });
    });

    it('пакеты не прочитались — сборка неполная', async () => {
        const { useCase, complectService, packageService } = createUseCase();
        complectService.findAll.mockResolvedValue([complectEntity]);
        packageService.findAllOrNull.mockResolvedValue(null);

        await expect(
            useCase.assemble('portal.bitrix24.ru'),
        ).resolves.toMatchObject({ complete: false });
    });

    it('регионы не прочитались — сборка неполная', async () => {
        const { useCase, complectService, stages } = createUseCase();
        complectService.findAll.mockResolvedValue([complectEntity]);
        stages.region.read.mockResolvedValue({ value: [], complete: false });

        await expect(
            useCase.assemble('portal.bitrix24.ru'),
        ).resolves.toMatchObject({ complete: false });
    });

    it('init отдаёт тот же каталог без признака — для публичной ссылки', async () => {
        const { useCase, complectService } = createUseCase();
        complectService.findAll.mockResolvedValue(null);

        const result = await useCase.init('portal.bitrix24.ru');

        expect(result).not.toHaveProperty('complete');
        expect(result.complects).toEqual({ prof: [], universal: [] });
    });

    it('регионы: справочник или связи портала null — раздел неполный', async () => {
        const vat = { coefficient: () => Promise.resolve(1.22) };
        const read = (all: unknown, own: unknown) =>
            new InitRegionService(
                {
                    findAll: () => Promise.resolve(all),
                    findByPortalId: () => Promise.resolve(own),
                } as never,
                vat as never,
            ).read(1);

        await expect(read([], [])).resolves.toEqual({
            value: [],
            complete: true,
        });
        await expect(read(null, [])).resolves.toMatchObject({
            complete: false,
        });
        await expect(read([], null)).resolves.toMatchObject({
            complete: false,
        });
    });
});
