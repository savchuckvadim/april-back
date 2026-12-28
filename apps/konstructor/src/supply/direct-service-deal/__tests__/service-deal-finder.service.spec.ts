import { Logger } from '@nestjs/common';
import { ServiceDealFinderService } from '../services/service-deal-finder.service';
import {
    COMPANY_ID,
    fieldsWithout,
    makeBitrix,
    makePortalModel,
    SOURCE_DEAL_ID,
} from './handover.fixtures';

const FOUND = {
    ID: '300',
    TITLE: 'ООО Ромашка',
    STAGE_ID: 'C5:REG_ONE',
    DATE_CREATE: '2026-09-01T10:15:00+03:00',
};

describe('ServiceDealFinderService: сервисная сделка по этой продаже', () => {
    const finder = new ServiceDealFinderService();

    const find = (
        bitrix: ReturnType<typeof makeBitrix>['bitrix'],
        over: {
            companyId?: number | null;
            portalModel?: ReturnType<typeof makePortalModel>;
        } = {},
    ) =>
        finder.find({
            bitrix,
            portalModel: makePortalModel(),
            sourceDealId: SOURCE_DEAL_ID,
            companyId: COMPANY_ID,
            ...over,
        });

    it('по полю-связи: точное совпадение среди открытых сделок воронки', async () => {
        const { bitrix, deal } = makeBitrix();
        deal.getList.mockResolvedValue({ result: [FOUND] });

        expect(await find(bitrix)).toEqual({
            id: 300,
            title: 'ООО Ромашка',
            stageId: 'C5:REG_ONE',
            createdAt: '2026-09-01T10:15:00+03:00',
            matchedBy: 'link',
        });
        expect(deal.getList).toHaveBeenCalledTimes(1);
        expect(deal.getList).toHaveBeenCalledWith(
            {
                CATEGORY_ID: '5',
                CLOSED: 'N',
                UF_CRM_TO_SALE_DEAL: ['D_100', '100'],
            },
            expect.any(Array),
            { ID: 'DESC' },
        );
    });

    it('связи нет: по компании, находка помечена вероятной', async () => {
        const { bitrix, deal } = makeBitrix();
        deal.getList
            .mockResolvedValueOnce({ result: [] })
            .mockResolvedValueOnce({ result: [FOUND] });

        expect(await find(bitrix)).toMatchObject({
            id: 300,
            matchedBy: 'company',
        });
        expect(deal.getList).toHaveBeenLastCalledWith(
            { CATEGORY_ID: '5', CLOSED: 'N', COMPANY_ID: '555' },
            expect.any(Array),
            { ID: 'DESC' },
        );
    });

    it('поля связи на портале нет: сразу по компании', async () => {
        const { bitrix, deal } = makeBitrix();

        expect(
            await find(bitrix, {
                portalModel: makePortalModel({
                    fields: fieldsWithout('to_sale_deal'),
                }),
            }),
        ).toBeNull();
        expect(deal.getList).toHaveBeenCalledTimes(1);
    });

    it('сделка без компании и связи: искать нечего', async () => {
        const { bitrix, deal } = makeBitrix();

        expect(await find(bitrix, { companyId: null })).toBeNull();
        expect(deal.getList).toHaveBeenCalledTimes(1);
    });

    it('Битрикс не ответил: окно откроется без подсказки', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { bitrix, deal } = makeBitrix();
        deal.getList.mockRejectedValue(new Error('timeout'));

        expect(await find(bitrix)).toBeNull();
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});
