import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { EventReportContext } from '../services/context/event-report.context';
import { SalesBaseDealService } from '../services/deal/sales-base-deal.service';

jest.mock('../services/entity/event-report-entity-fields.model', () => ({
    EDealRole: { BASE: 'base' },
    EventReportEntityFieldsModel: jest.fn().mockImplementation(() => ({
        toFields: () => ({}),
    })),
}));

jest.mock('../services/deal/deal-target-stage.calculator', () => ({
    composeStageId: (category: string, stage: string) =>
        `C${category}:${stage}`,
    detectEventFromBaseStage: () => null,
    getSalesBaseTargetStageCode: () => 'WON',
}));

/**
 * Источник продажи в основной сделке (21.12.2026): при продаже код
 * выбранного источника пишется в `op_sale_source` — его читают «Финансы →
 * Продажи». Не выбран — поле не трогаем; поля нет на портале — пропуск.
 */
const CATALOG = [
    {
        code: 'sale_src_xo',
        title: 'ХО',
        types: [],
        group: 'sale_source' as const,
    },
    {
        code: 'sale_src_site',
        title: 'Сайт',
        types: [],
        group: 'sale_source' as const,
    },
];

const makeContext = (over: {
    isSuccessSale?: boolean;
    tags?: string[];
}): EventReportContext =>
    ({
        isPostSale: false,
        isSuccessSale: over.isSuccessSale ?? true,
        isFail: false,
        isNoCall: false,
        ownerLinkFields: {},
        stageRuleSettings: {},
        workResponsibleId: 433,
        company: null,
        lead: null,
        ownerDeal: null,
        ownerDealContactIds: [],
        planContact: null,
        reportContact: null,
        currentBaseDeal: { ID: 110153, STAGE_ID: 'C31:NEW' },
        dto: { report: { tags: over.tags }, sale: {} },
        kpiSigns: { tagCatalog: CATALOG, clientType: null },
    }) as unknown as EventReportContext;

const makeService = (fieldId = 'UF_CRM_OP_SALE_SOURCE') =>
    new SalesBaseDealService(
        { batch: { deal: { set: jest.fn() } } } as unknown as BitrixService,
        {
            getDealCategoryByCode: () => ({ bitrixId: 31, stages: [] }),
            getEntityFieldByCode: () => undefined,
            getDealFieldBitrixIdByCode: (code: string) =>
                code === 'op_sale_source' ? fieldId : '',
        } as unknown as PortalModel,
    );

describe('SalesBaseDealService: источник продажи', () => {
    it('продажа с источником — код в поле сделки', () => {
        const service = makeService();
        service.queue(makeContext({ tags: ['sale_src_site', 'sale_src_xo'] }));

        expect(service.pendingUpdate?.fields).toMatchObject({
            UF_CRM_OP_SALE_SOURCE: 'sale_src_xo',
        });
    });

    it('источник не выбран — поле сделки не трогаем', () => {
        const service = makeService();
        service.queue(makeContext({ tags: [] }));

        expect(
            service.pendingUpdate?.fields.UF_CRM_OP_SALE_SOURCE,
        ).toBeUndefined();
    });

    it('не продажа — источник не пишется', () => {
        const service = makeService();
        service.queue(
            makeContext({ isSuccessSale: false, tags: ['sale_src_xo'] }),
        );

        expect(
            service.pendingUpdate?.fields.UF_CRM_OP_SALE_SOURCE,
        ).toBeUndefined();
    });

    it('поля на портале нет — пропуск без ошибки', () => {
        const service = makeService('');
        service.queue(makeContext({ tags: ['sale_src_xo'] }));

        expect(service.pendingUpdate?.fields).not.toHaveProperty('');
    });
});
