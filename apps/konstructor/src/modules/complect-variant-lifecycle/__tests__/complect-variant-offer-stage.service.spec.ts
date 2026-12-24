import { Test } from '@nestjs/testing';
import { PBXService } from '@lib/pbx';
import { COMPLECT_VARIANT_STAGE } from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import { ComplectVariantLifecycleService } from '../services/complect-variant-lifecycle.service';
import { ComplectVariantOfferStageService } from '../services/complect-variant-offer-stage.service';

/**
 * Стадия «КП» участникам: точка одна — генерация КП. Best-effort: сбой
 * портала или смарта КП не ломает, оно уже сохранено.
 */
const setup = async (init = jest.fn()) => {
    init.mockResolvedValue({ bitrix: {}, PortalModel: {} });
    const moduleRef = await Test.createTestingModule({
        providers: [
            ComplectVariantOfferStageService,
            { provide: PBXService, useValue: { init } },
        ],
    }).compile();
    return { service: moduleRef.get(ComplectVariantOfferStageService), init };
};

describe('ComplectVariantOfferStageService', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('участники переводятся на стадию «КП» только вперёд, одним вызовом', async () => {
        const markStageForward = jest
            .spyOn(
                ComplectVariantLifecycleService.prototype,
                'markStageForward',
            )
            .mockResolvedValue({ requested: 2, moved: 2, skipped: 0 });
        const { service, init } = await setup();

        await service.markOffer('test.bitrix24.ru', [
            { variantSmartId: 11 },
            { variantSmartId: 12 },
        ]);

        expect(init).toHaveBeenCalledWith('test.bitrix24.ru');
        expect(markStageForward).toHaveBeenCalledTimes(1);
        expect(markStageForward).toHaveBeenCalledWith(
            'test.bitrix24.ru',
            [11, 12],
            COMPLECT_VARIANT_STAGE.OFFER,
        );
    });

    it('варианты без элемента смарта пропускаются; нет ни одного — на портал не ходим', async () => {
        const markStageForward = jest
            .spyOn(
                ComplectVariantLifecycleService.prototype,
                'markStageForward',
            )
            .mockResolvedValue({ requested: 1, moved: 1, skipped: 0 });
        const { service, init } = await setup();

        await service.markOffer('test.bitrix24.ru', [
            { variantSmartId: null },
            { variantSmartId: 0 },
            { variantSmartId: 7 },
        ]);
        expect(markStageForward).toHaveBeenCalledWith(
            'test.bitrix24.ru',
            [7],
            COMPLECT_VARIANT_STAGE.OFFER,
        );

        init.mockClear();
        await service.markOffer('test.bitrix24.ru', [{ variantSmartId: null }]);
        await service.markOffer('test.bitrix24.ru', []);
        await service.markOffer('test.bitrix24.ru', undefined);
        expect(init).not.toHaveBeenCalled();
    });

    it('сбой подключения к порталу не бросается наружу', async () => {
        const markStageForward = jest.spyOn(
            ComplectVariantLifecycleService.prototype,
            'markStageForward',
        );
        const { service, init } = await setup();
        init.mockRejectedValue(new Error('портал недоступен'));

        await expect(
            service.markOffer('test.bitrix24.ru', [{ variantSmartId: 11 }]),
        ).resolves.toBeUndefined();
        expect(markStageForward).not.toHaveBeenCalled();
    });

    it('сбой перевода стадии не бросается наружу', async () => {
        jest.spyOn(
            ComplectVariantLifecycleService.prototype,
            'markStageForward',
        ).mockRejectedValue(new Error('смарт не отвечает'));
        const { service } = await setup();

        await expect(
            service.markOffer('test.bitrix24.ru', [{ variantSmartId: 11 }]),
        ).resolves.toBeUndefined();
    });
    it('markInvoice ставит стадию «Счёт» только вперёд и не бросает при сбое', async () => {
        const markStageForward = jest
            .spyOn(
                ComplectVariantLifecycleService.prototype,
                'markStageForward',
            )
            .mockResolvedValueOnce({ requested: 1, moved: 1, skipped: 0 })
            .mockRejectedValueOnce(new Error('портал недоступен'));
        const { service } = await setup();

        await service.markInvoice('test.bitrix24.ru', [
            { variantSmartId: 5231 },
        ]);
        expect(markStageForward).toHaveBeenCalledWith(
            'test.bitrix24.ru',
            [5231],
            COMPLECT_VARIANT_STAGE.INVOICE,
        );

        await expect(
            service.markInvoice('test.bitrix24.ru', [{ variantSmartId: 5231 }]),
        ).resolves.toBeUndefined();
    });

    describe('belongsToDeal', () => {
        const portalWith = (entityTypeId: number | null) => ({
            getSmartByType: jest.fn(() =>
                entityTypeId ? { entityTypeId } : null,
            ),
        });
        /** Сервис на портале с заданным смартом и ответом `item.get`. */
        const serviceWith = async (
            item: unknown,
            smart: number | null = 1040,
            get: jest.Mock = jest.fn().mockResolvedValue({ result: { item } }),
        ) => {
            const ctx = await setup();
            ctx.init.mockResolvedValue({
                bitrix: { item: { get } },
                PortalModel: portalWith(smart),
            });
            return { service: ctx.service, get };
        };

        it('родитель элемента равен сделке: true', async () => {
            const { service, get } = await serviceWith({
                id: 5231,
                parentId2: 105819,
            });

            await expect(
                service.belongsToDeal('test.bitrix24.ru', 105819, 5231),
            ).resolves.toBe(true);
            expect(get).toHaveBeenCalledWith('5231', '1040', [
                'id',
                'parentId2',
            ]);
        });

        it('родитель строкой: сравнивается как число', async () => {
            const { service } = await serviceWith({
                id: 5231,
                parentId2: '105819',
            });

            await expect(
                service.belongsToDeal('test.bitrix24.ru', 105819, 5231),
            ).resolves.toBe(true);
        });

        it('чужая сделка: false', async () => {
            const { service } = await serviceWith({
                id: 5231,
                parentId2: 777,
            });

            await expect(
                service.belongsToDeal('test.bitrix24.ru', 105819, 5231),
            ).resolves.toBe(false);
        });

        it('элемента нет или смарта нет на портале: false', async () => {
            const missing = await serviceWith(undefined);
            await expect(
                missing.service.belongsToDeal('test.bitrix24.ru', 105819, 5231),
            ).resolves.toBe(false);
            const noSmart = await serviceWith({ parentId2: 105819 }, null);
            await expect(
                noSmart.service.belongsToDeal('test.bitrix24.ru', 105819, 5231),
            ).resolves.toBe(false);
        });

        it('сбой портала: false, исключения нет', async () => {
            const { service } = await serviceWith(
                null,
                1040,
                jest.fn().mockRejectedValue(new Error('портал недоступен')),
            );

            await expect(
                service.belongsToDeal('test.bitrix24.ru', 105819, 5231),
            ).resolves.toBe(false);
        });
    });
});
