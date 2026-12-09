import { CompanyWorkService } from '../services/company-work.service';
import { LeadToWorkContext } from '../services/lead-to-work-context.service';

const context = (over: Partial<LeadToWorkContext> = {}): LeadToWorkContext => ({
    lead: { ID: '42' } as never,
    company: { ID: '271217' } as never,
    existingOurDeal: null,
    existingXoDeal: null,
    convertedDeals: [],
    fromLeadDeals: [],
    openTasks: [],
    openActivities: [],
    contactIds: [],
    isConverted: false,
    warnings: [],
    ...over,
});

const makeBitrix = (result: Record<string, unknown>) => {
    const getList = jest.fn();
    return {
        getList,
        bitrix: {
            batch: { deal: { getList } },
            api: {
                callBatchWithConcurrency: jest
                    .fn()
                    .mockResolvedValue([{ result }]),
            },
        },
    };
};

const portal = (bitrixId: string | null = '5') => ({
    getDealCategoryByCode: () => (bitrixId === null ? undefined : { bitrixId }),
});

describe('CompanyWorkService', () => {
    it('открытая основная компании подставляется в контекст с пометкой', async () => {
        const { bitrix, getList } = makeBitrix({
            cw_co_271217: [{ ID: '282185', CATEGORY_ID: '5', CLOSED: 'N' }],
        });
        const out = await new CompanyWorkService(
            bitrix as never,
            portal() as never,
        ).attach([{ leadId: 42, isXo: 'N', ctx: context() }]);

        expect(getList).toHaveBeenCalledWith(
            'cw_co_271217',
            { COMPANY_ID: 271217, CATEGORY_ID: '5', CLOSED: 'N' },
            expect.any(Array),
            expect.any(Object),
        );
        const ctx = out.get(42);
        expect((ctx?.existingOurDeal as unknown as { ID: string }).ID).toBe(
            '282185',
        );
        expect(ctx?.joinedToCompanyWork).toBe(true);
        expect(ctx?.warnings.join(' ')).toContain('282185');
    });

    it('у компании нет открытой основной — контекст не меняется', async () => {
        const { bitrix } = makeBitrix({ cw_co_271217: [] });
        const out = await new CompanyWorkService(
            bitrix as never,
            portal() as never,
        ).attach([{ leadId: 42, isXo: 'N', ctx: context() }]);
        expect(out.size).toBe(0);
    });

    it('ХО и лид со своей открытой основной — Битрикс не читается', async () => {
        const { bitrix, getList } = makeBitrix({});
        const out = await new CompanyWorkService(
            bitrix as never,
            portal() as never,
        ).attach([
            { leadId: 1, isXo: 'Y', ctx: context() },
            {
                leadId: 2,
                isXo: 'N',
                ctx: context({
                    existingOurDeal: {
                        ID: '10',
                        CATEGORY_ID: '5',
                        CLOSED: 'N',
                    } as never,
                }),
            },
        ]);
        expect(getList).not.toHaveBeenCalled();
        expect(out.size).toBe(0);
    });

    it('воронка ОП не сконфигурирована — ничего не делаем', async () => {
        const { bitrix, getList } = makeBitrix({});
        const out = await new CompanyWorkService(
            bitrix as never,
            portal(null) as never,
        ).attach([{ leadId: 42, isXo: 'N', ctx: context() }]);
        expect(getList).not.toHaveBeenCalled();
        expect(out.size).toBe(0);
    });
});
