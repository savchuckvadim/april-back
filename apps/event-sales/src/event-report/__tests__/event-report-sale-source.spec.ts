import { EventReportContext } from '../services/context/event-report.context';
import { EventReportKpiPayloadBuilder } from '../services/kpi-list/event-report-kpi-payload.builder';
import { DealFlowResult } from '../services/deal/event-report-deal-flow.service';
import {
    reportSaleSource,
    saleSourceDealFields,
} from '../services/sale-source/sale-source';
import type { KpiEventPayload } from '../../shared/kpi-list-flow/type/kpi-event-payload.type';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';

/**
 * Источник продажи (решение владельца 21.12.2026): запись каталога с
 * группой `sale_source`, ровно один на продажу. Код встаёт ТОЛЬКО на
 * финальную запись «Продажа» — без гейта по типу события (быстрый итог без
 * дела типа не имеет) и не на запись звонка / план (двойной счёт в
 * «в т. ч.»). Из нескольких — первый по порядку каталога.
 */
const NOW = new Date('2026-12-21T09:00:00.000Z');

const XO = {
    code: 'sale_src_xo',
    title: 'ХО',
    types: [],
    group: 'sale_source' as const,
};
const SITE = {
    code: 'sale_src_site',
    title: 'Заявка с сайта',
    types: [],
    group: 'sale_source' as const,
};
const VIP = { code: 'vip', title: 'VIP', types: [] };
const CATALOG = [XO, VIP, SITE];

const makePortal = () => ({ getTimezone: () => 'Europe/Moscow' });

const deals: DealFlowResult = {
    baseDealId: null,
    newPlanPresDealId: null,
    newUnplannedPresDealId: null,
};

interface CtxOver {
    eventType?: string | null;
    tags?: string[];
    workStatus?: string;
}

const makeCtx = (over: CtxOver = {}): EventReportContext => {
    const ctx = new EventReportContext(
        {
            currentTask:
                over.eventType === null
                    ? null
                    : { eventType: over.eventType ?? 'warm' },
            presentation: { isPresentationDone: false },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: over.workStatus ?? 'success' } },
                tags: over.tags,
            },
            plan: { isActive: false },
        } as never,
        makePortal() as never,
        {
            entityType: 'company',
            entityId: 700,
            currentPresDeal: null,
            currentBaseDeal: { ID: '50' },
        } as never,
        NOW,
    );
    ctx.setKpiSigns({ tagCatalog: CATALOG, clientType: null });
    return ctx;
};

const build = (ctx: EventReportContext): KpiEventPayload[] =>
    new EventReportKpiPayloadBuilder(
        makePortal() as never,
        ctx,
        deals,
    ).buildAll();

const final = (payloads: KpiEventPayload[]) =>
    payloads.find(p => p.items.event_type === 'ev_success');
const report = (payloads: KpiEventPayload[]) =>
    payloads.find(
        p => p.items.event_type === 'call' && p.items.event_action === 'done',
    );

describe('источник продажи в записях KPI', () => {
    it('продажа по делу: источник только на финале, на записи звонка — нет', () => {
        const payloads = build(makeCtx({ tags: ['sale_src_xo', 'vip'] }));

        expect(final(payloads)?.values.tags).toEqual(['vip', 'sale_src_xo']);
        expect(report(payloads)?.values.tags).toEqual(['vip']);
    });

    it('быстрый итог без дела (типа события нет): источник всё равно на финале', () => {
        const payloads = build(
            makeCtx({ eventType: null, tags: ['sale_src_site'] }),
        );

        expect(final(payloads)?.values.tags).toEqual(['sale_src_site']);
    });

    it('два источника — на финале первый по порядку каталога', () => {
        const payloads = build(
            makeCtx({ tags: ['sale_src_site', 'sale_src_xo'] }),
        );

        expect(final(payloads)?.values.tags).toEqual(['sale_src_xo']);
    });

    it('источник вне каталога и обычный признак группой не считаются', () => {
        const payloads = build(makeCtx({ tags: ['sale_src_seminar'] }));

        expect(final(payloads)?.values.tags).toBeUndefined();
    });

    it('не продажа (отказ) — источника нет', () => {
        const ctx = makeCtx({ workStatus: 'fail', tags: ['sale_src_xo'] });

        expect(reportSaleSource(ctx)).toEqual({ code: null, dropped: [] });
    });
});

describe('источник продажи: поле основной сделки', () => {
    const portalWith = (fieldId: string) =>
        ({
            getDealFieldBitrixIdByCode: (code: string) =>
                code === 'op_sale_source' ? fieldId : '',
        }) as unknown as PortalModel;

    it('поле установлено — код источника в его UF-имя', () => {
        expect(
            saleSourceDealFields(
                portalWith('UF_CRM_OP_SALE_SOURCE'),
                'sale_src_xo',
            ),
        ).toEqual({ UF_CRM_OP_SALE_SOURCE: 'sale_src_xo' });
    });

    it('пустой код — очистка поля', () => {
        expect(
            saleSourceDealFields(portalWith('UF_CRM_OP_SALE_SOURCE'), ''),
        ).toEqual({ UF_CRM_OP_SALE_SOURCE: '' });
    });

    it('поля на портале нет — ничего не пишем', () => {
        expect(saleSourceDealFields(portalWith(''), 'sale_src_xo')).toEqual({});
    });
});
