import { tmcDealFollowsWork } from '../lib/tmc-deal-follows-work';
import { ITEM, makeCtx, portal } from './transfer-work.harness';

/**
 * Сделка ТМЦ при передаче работы: клиента ОП отдали другому менеджеру ОП —
 * заявка остаётся у сотрудника ТМЦ. Основная 1024 в заглушке за #5.
 */
const withTmc = {
    ...portal,
    getDealCategoryByCode: (code: string) => {
        if (code === 'sales_base') return { bitrixId: '3', stages: [] };
        if (code === 'tmc_base') return { bitrixId: '103', stages: [] };
        return undefined;
    },
} as unknown as typeof portal;

const tmcDeal = (ownerId: string) => ({
    ID: '216795',
    CATEGORY_ID: '103',
    ASSIGNED_BY_ID: ownerId,
    CLOSED: 'N',
});

const tmcUpdates = async (ownerId: string) => {
    const { ctx, dealUpdates, useCase } = makeCtx([], {
        portal: withTmc,
        companyDeals: [tmcDeal(ownerId)],
    });
    await useCase.execute(ctx as never, [ITEM]);
    return dealUpdates.filter(({ id }) => id === 216795);
};

describe('TransferWorkUseCase — сделка ТМЦ', () => {
    it('заявка сотрудника ТМЦ остаётся у него', async () => {
        expect(await tmcUpdates('611')).toEqual([]);
    });

    it('сделка ТМЦ того же сотрудника, что и основная, переезжает с работой', async () => {
        expect(await tmcUpdates('5')).toEqual([
            { id: 216795, fields: { ASSIGNED_BY_ID: '8' } },
        ]);
    });
});

describe('tmcDealFollowsWork', () => {
    it('основной сделки нет — клиент целиком у ТМЦ, сделка переезжает', () => {
        expect(tmcDealFollowsWork({ ASSIGNED_BY_ID: '611' }, [])).toBe(true);
    });

    it('id приходит строкой и числом — сравнение по значению', () => {
        expect(
            tmcDealFollowsWork({ ASSIGNED_BY_ID: '611' }, [
                { ASSIGNED_BY_ID: 611 as never },
            ]),
        ).toBe(true);
    });
});
