import { BitrixService } from '@/modules/bitrix';
import { IPSmart } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { ActSmart } from '../services/smart/act-smart.resolver';
import { CategorySmartActService } from '../services/smart/category-smart-act.service';
import { SmartActService } from '../services/smart/smart-act.service';

/**
 * Стадии смарта «Акт» как на gsr-портале (роль → STATUS_ID, SORT):
 * Запланирован(PREPARATION,20) < Выписан(CLIENT,30) < У клиента(31) < Оплачен(32) < Сдан(SUCCESS,40).
 */
const STAGES = [
    { STATUS_ID: 'DT1044_21:NEW', SORT: 10, CATEGORY_ID: 21 },
    { STATUS_ID: 'DT1044_21:PREPARATION', SORT: 20, CATEGORY_ID: 21 },
    { STATUS_ID: 'DT1044_21:CLIENT', SORT: 30, CATEGORY_ID: 21 },
    { STATUS_ID: 'DT1044_21:UC_980XQ7', SORT: 31, CATEGORY_ID: 21 }, // У клиента
    { STATUS_ID: 'DT1044_21:UC_PATLI3', SORT: 32, CATEGORY_ID: 21 }, // Оплачен
    { STATUS_ID: 'DT1044_21:SUCCESS', SORT: 40, CATEGORY_ID: 21 },
];

const findStage = (statusId: string) =>
    STAGES.find(s => s.STATUS_ID === statusId)!;

/** Портал, где номер смарта актов — 57, а не 13, как на gsr. */
const ACT: ActSmart = {
    smart: { entityTypeId: 1044 } as IPSmart,
    fields: {
        from: 'ufCrm57PeriodFrom',
        to: 'ufCrm57PeriodTo',
        quantity: 'ufCrm57ProductCount',
    },
};

function buildService(updateMock: jest.Mock, addMock = jest.fn()) {
    const bitrix = {
        item: { update: updateMock, add: addMock },
    } as unknown as BitrixService;

    const categorySmartActService = {
        getSmartStageDataForCreate: jest.fn().mockResolvedValue({
            new: { stage: findStage('DT1044_21:NEW'), category: null },
            planned: {
                stage: findStage('DT1044_21:PREPARATION'),
                category: null,
            },
            inwork: { stage: findStage('DT1044_21:CLIENT'), category: null },
            success: { stage: findStage('DT1044_21:SUCCESS'), category: null },
        }),
        getCategorySmartAct: jest
            .fn()
            .mockResolvedValue({ category: { id: 21 }, stages: STAGES }),
    } as unknown as CategorySmartActService;

    return new SmartActService(
        'service-test.bitrix24.ru',
        bitrix,
        ACT,
        categorySmartActService,
    );
}

describe('SmartActService: поля акта — с именами своего портала', () => {
    it('новый акт', async () => {
        const add = jest
            .fn()
            .mockResolvedValue({ result: { item: { id: '901' } } });
        const service = buildService(jest.fn(), add);

        const id = await service.createSmartAct({
            dealId: 77,
            companyId: 5,
            responsibleId: 12,
            productQuantity: 1,
            productCoefficient: 12,
            smartItems: { items: [], count: 0 },
            from: '2027-01-01T00:00:00+03:00',
            to: '2027-01-31T00:00:00+03:00',
            quantity: 1,
            stageType: 'planned',
        });

        expect(id).toBe(901);
        expect(add).toHaveBeenCalledWith(
            '1044',
            expect.objectContaining({
                parentId2: 77,
                companyId: 5,
                stageId: 'DT1044_21:PREPARATION',
                ufCrm57PeriodFrom: '2027-01-01T00:00:00+03:00',
                ufCrm57PeriodTo: '2027-01-31T00:00:00+03:00',
                ufCrm57ProductCount: 1,
            }),
        );
    });

    it('новый период существующего акта', async () => {
        const update = jest.fn().mockResolvedValue({});
        await buildService(update).updateSmartActFromTo(9, 'с', 'по');
        expect(update).toHaveBeenCalledWith(9, 1044, {
            ufCrm57PeriodFrom: 'с',
            ufCrm57PeriodTo: 'по',
        });
    });
});

describe('SmartActService.ensureStageForward', () => {
    it('двигает Запланирован → Выписан (вперёд по SORT)', async () => {
        const update = jest.fn().mockResolvedValue({});
        const service = buildService(update);

        const changed = await service.ensureStageForward(
            777,
            'DT1044_21:PREPARATION',
            'inwork',
        );

        expect(changed).toBe(true);
        expect(update).toHaveBeenCalledWith(777, 1044, {
            stageId: 'DT1044_21:CLIENT',
        });
    });

    it('закрывает Выписан → Сдан (success)', async () => {
        const update = jest.fn().mockResolvedValue({});
        const service = buildService(update);

        const changed = await service.ensureStageForward(
            5,
            'DT1044_21:CLIENT',
            'success',
        );

        expect(changed).toBe(true);
        expect(update).toHaveBeenCalledWith(5, 1044, {
            stageId: 'DT1044_21:SUCCESS',
        });
    });

    it('НЕ откатывает ручную «Оплачен» назад в «Выписан» (target inwork)', async () => {
        const update = jest.fn().mockResolvedValue({});
        const service = buildService(update);

        const changed = await service.ensureStageForward(
            9,
            'DT1044_21:UC_PATLI3', // Оплачен, SORT 32 > 30
            'inwork',
        );

        expect(changed).toBe(false);
        expect(update).not.toHaveBeenCalled();
    });

    it('НЕ реанимирует уже закрытый Сдан (target success)', async () => {
        const update = jest.fn().mockResolvedValue({});
        const service = buildService(update);

        const changed = await service.ensureStageForward(
            1,
            'DT1044_21:SUCCESS',
            'success',
        );

        expect(changed).toBe(false);
        expect(update).not.toHaveBeenCalled();
    });

    it('двигает «Оплачен» → Сдан, когда месяц прошёл (target success)', async () => {
        const update = jest.fn().mockResolvedValue({});
        const service = buildService(update);

        const changed = await service.ensureStageForward(
            3,
            'DT1044_21:UC_PATLI3', // Оплачен, SORT 32 < 40
            'success',
        );

        expect(changed).toBe(true);
        expect(update).toHaveBeenCalledWith(3, 1044, {
            stageId: 'DT1044_21:SUCCESS',
        });
    });

    it('неизвестная/пустая текущая стадия — двигает в целевую', async () => {
        const update = jest.fn().mockResolvedValue({});
        const service = buildService(update);

        const changed = await service.ensureStageForward(2, null, 'planned');

        expect(changed).toBe(true);
        expect(update).toHaveBeenCalledWith(2, 1044, {
            stageId: 'DT1044_21:PREPARATION',
        });
    });
});
