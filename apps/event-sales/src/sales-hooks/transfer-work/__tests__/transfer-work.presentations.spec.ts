import { ITEM, makeCtx, portal } from './transfer-work.harness';

/**
 * Запланированные презентации при передаче работы ПЕРЕХОДЯТ новому
 * ответственному (сделка «ОП Презентации» и элемент смарта), а не
 * закрываются в «Отказ после презентации» (решение владельца 03.12.2026;
 * garantservisvoronezh, 27003: передача закрыла запланированную 130763).
 * ХО-сделки по-прежнему закрываются — про них решения не было.
 */

const withPresentations = {
    ...portal,
    getDealCategoryByCode: (code: string) => {
        if (code === 'sales_base') return { bitrixId: '3', stages: [] };
        if (code === 'sales_presentation') {
            return {
                bitrixId: '35',
                stages: [{ code: 'spres_fail', bitrixId: 'FAIL' }],
            };
        }
        if (code === 'sales_xo') {
            return {
                bitrixId: '33',
                stages: [{ code: 'xo_fail', bitrixId: 'LOSE' }],
            };
        }
        return undefined;
    },
} as unknown as typeof portal;

const PRES_INFO = {
    entityTypeId: 1062,
    ufKeyByCode: {
        PRES_BASE_DEAL: 'ufCrm11BaseDeal',
        PRES_DEAL: 'ufCrm11Deal',
        PRES_COMPANY: 'ufCrm11Company',
    },
    stageIdByCode: {
        pres_new: 'DT1062_29:NEW',
        pres_plan: 'DT1062_29:PLAN',
        pres_pending: 'DT1062_29:PENDING',
    },
};

const openDeal = (id: string, categoryId: string) => ({
    ID: id,
    CATEGORY_ID: categoryId,
    ASSIGNED_BY_ID: '5',
    CLOSED: 'N',
});

describe('TransferWorkUseCase — запланированные презентации', () => {
    it('сделка презентации компании переходит новому ответственному, ХО закрывается', async () => {
        const { ctx, dealUpdates, useCase } = makeCtx([], {
            portal: withPresentations,
            companyDeals: [openDeal('130763', '35'), openDeal('127783', '33')],
        });

        const result = await useCase.execute(ctx as never, [ITEM]);

        const pres = dealUpdates.filter(update => update.id === 130763);
        expect(pres).toEqual([{ id: 130763, fields: { ASSIGNED_BY_ID: '8' } }]);
        expect(dealUpdates).toContainEqual({
            id: 127783,
            fields: { STAGE_ID: 'C33:LOSE' },
        });
        expect(result.warnings.join(' ')).not.toContain('Презентации');
    });

    it('без компании сделка презентации находится по ссылке на основную', async () => {
        const { ctx, dealUpdates, dealAll, useCase } = makeCtx([], {
            portal: withPresentations,
            linkedPresDeals: [{ ID: '131201' }],
        });

        await useCase.execute(ctx as never, [
            { ...ITEM, companyId: undefined },
        ]);

        expect(dealAll).toHaveBeenCalledWith(
            {
                CATEGORY_ID: '35',
                CLOSED: 'N',
                UF_CRM_TO_BASE_SALES: ['1024', 'D_1024'],
            },
            ['ID'],
        );
        expect(dealUpdates).toContainEqual({
            id: 131201,
            fields: { ASSIGNED_BY_ID: '8' },
        });
    });

    it('элементы смарта «Запланирована»/«Перенос» этого клиента — новому ответственному, чужие не трогаем', async () => {
        const { ctx, itemUpdates, itemListAll, useCase } = makeCtx([], {
            portal: withPresentations,
            presInfo: PRES_INFO,
            linkedPresDeals: [{ ID: '131201' }],
            presElements: [
                { id: 2319, ufCrm11BaseDeal: '1024' },
                { id: 2320, ufCrm11Deal: 'D_131201' },
                { id: 2321, ufCrm11Company: 'CO_7' },
                { id: 2400, ufCrm11BaseDeal: '5555' },
            ],
        });

        await useCase.execute(ctx as never, [ITEM]);

        // Заявки ТМЦ («Заявка», «На согласовании») не трогаем.
        expect(itemListAll).toHaveBeenCalledWith(
            '1062',
            { stageId: ['DT1062_29:PLAN', 'DT1062_29:PENDING'] },
            ['id', 'ufCrm11BaseDeal', 'ufCrm11Deal', 'ufCrm11Company'],
        );
        expect(itemUpdates).toEqual([
            { id: 2319, entityTypeId: '1062', fields: { assignedById: 8 } },
            { id: 2320, entityTypeId: '1062', fields: { assignedById: 8 } },
            { id: 2321, entityTypeId: '1062', fields: { assignedById: 8 } },
        ]);
    });

    it('чтение презентаций упало — передача идёт дальше, причина в предупреждениях', async () => {
        const { ctx, dealUpdates, useCase } = makeCtx([], {
            portal: withPresentations,
            linkedPresDeals: new Error('timeout'),
        });

        const result = await useCase.execute(ctx as never, [ITEM]);

        const base = dealUpdates.find(update => update.id === 1024);
        expect(base?.fields.ASSIGNED_BY_ID).toBe('8');
        expect(result.warnings.join(' ')).toContain(
            'сделки презентаций по основной не прочитаны',
        );
    });
});
