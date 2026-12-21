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
 * Источники продажи в основной сделке (21.12.2026): при продаже коды
 * выбранных источников (`sale.sources`, в порядке каталога) пишутся в
 * `op_sale_source` через запятую — их читают «Финансы → Продажи». Не
 * выбраны — поле не трогаем; поля нет на портале — пропуск.
 */
const CATALOG = [
    { code: 'law_forum', title: 'Юрфорум', types: ['presentation', 'sale'] },
    { code: 'sale_src_xo', title: 'ХО', types: ['sale'] },
    { code: 'vip', title: 'VIP', types: [] },
];

const makeContext = (over: {
    isSuccessSale?: boolean;
    sources?: string[];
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
        dto: { report: { tags: over.tags }, sale: { sources: over.sources } },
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

describe('SalesBaseDealService: источники продажи', () => {
    it('продажа с источниками — коды через запятую в порядке каталога', () => {
        const service = makeService();
        service.queue(
            makeContext({ sources: ['sale_src_xo', 'law_forum', 'vip'] }),
        );

        expect(service.pendingUpdate?.fields).toMatchObject({
            UF_CRM_OP_SALE_SOURCE: 'law_forum,sale_src_xo',
        });
    });

    it('источник берётся только из sale.sources, не из report.tags', () => {
        const service = makeService();
        service.queue(makeContext({ tags: ['law_forum', 'sale_src_xo'] }));

        expect(
            service.pendingUpdate?.fields.UF_CRM_OP_SALE_SOURCE,
        ).toBeUndefined();
    });

    it('источники не выбраны — поле сделки не трогаем', () => {
        const service = makeService();
        service.queue(makeContext({ sources: [] }));

        expect(
            service.pendingUpdate?.fields.UF_CRM_OP_SALE_SOURCE,
        ).toBeUndefined();
    });

    it('не продажа — источники не пишутся', () => {
        const service = makeService();
        service.queue(
            makeContext({ isSuccessSale: false, sources: ['sale_src_xo'] }),
        );

        expect(
            service.pendingUpdate?.fields.UF_CRM_OP_SALE_SOURCE,
        ).toBeUndefined();
    });

    it('поля на портале нет — пропуск без ошибки', () => {
        const service = makeService('');
        service.queue(makeContext({ sources: ['sale_src_xo'] }));

        expect(service.pendingUpdate?.fields).not.toHaveProperty('');
    });
});
