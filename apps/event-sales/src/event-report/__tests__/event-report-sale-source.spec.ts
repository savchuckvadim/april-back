import { EventReportContext } from '../services/context/event-report.context';
import { EventReportKpiPayloadBuilder } from '../services/kpi-list/event-report-kpi-payload.builder';
import { DealFlowResult } from '../services/deal/event-report-deal-flow.service';
import {
    reportSaleSources,
    saleSourceDealFields,
} from '../services/sale-source/sale-source';
import type { KpiEventPayload } from '../../shared/kpi-list-flow/type/kpi-event-payload.type';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';

/**
 * Источники продажи (решения владельца 21.12.2026): признаки каталога с
 * типом `sale`, один или несколько, приходят в `sale.sources` (не в
 * report.tags). Встают ТОЛЬКО на финальную запись «Продажа» — без гейта по
 * типу события и в порядке каталога. Обычные признаки на финале — как на
 * проде, но без признаков с типом `sale`. Звонок, «Презентация состоялась»
 * и план источников не несут; признак с двумя ролями у презентации —
 * обычный признак.
 */
const NOW = new Date('2026-12-21T09:00:00.000Z');

const LAW_FORUM = {
    code: 'law_forum',
    title: 'Юрфорум',
    types: ['presentation', 'sale'],
};
const VIP = { code: 'vip', title: 'VIP', types: [] };
const WEBINAR = { code: 'webinar', title: 'Вебинар', types: ['warm', 'sale'] };
const XO = { code: 'sale_src_xo', title: 'ХО', types: ['sale'] };
const SITE = { code: 'sale_src_site', title: 'Сайт', types: ['sale'] };
const CATALOG = [LAW_FORUM, VIP, WEBINAR, XO, SITE];

const makePortal = () => ({ getTimezone: () => 'Europe/Moscow' });

const deals: DealFlowResult = {
    baseDealId: null,
    newPlanPresDealId: null,
    newUnplannedPresDealId: null,
};

interface CtxOver {
    eventType?: string | null;
    tags?: string[];
    sources?: string[];
    workStatus?: string;
    presentationDone?: boolean;
    planType?: string | null;
}

const makeCtx = (over: CtxOver = {}): EventReportContext => {
    const ctx = new EventReportContext(
        {
            currentTask:
                over.eventType === null
                    ? null
                    : { eventType: over.eventType ?? 'warm' },
            presentation: {
                isPresentationDone: over.presentationDone ?? false,
            },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: over.workStatus ?? 'success' } },
                tags: over.tags,
            },
            sale: { sources: over.sources },
            plan: over.planType
                ? {
                      isActive: true,
                      isPlanned: true,
                      type: { current: { code: over.planType } },
                      deadline: '28.12.2026 10:00:00',
                  }
                : { isActive: false },
        } as never,
        makePortal() as never,
        {
            entityType: 'company',
            entityId: 700,
            currentPresDeal:
                over.eventType === 'presentation' ? { ID: '77' } : null,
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

const record = (
    payloads: KpiEventPayload[],
    eventType: string,
    action = 'done',
): KpiEventPayload | undefined =>
    payloads.find(
        p =>
            p.items.event_type === eventType && p.items.event_action === action,
    );

const allTags = (payloads: KpiEventPayload[]): string[] =>
    payloads.flatMap(p => p.values.tags ?? []);

describe('источники продажи в записях KPI', () => {
    it('несколько источников — на финале «Продажа» в порядке каталога, после обычных признаков', () => {
        const payloads = build(
            makeCtx({
                tags: ['vip'],
                sources: ['sale_src_site', 'sale_src_xo'],
            }),
        );

        expect(record(payloads, 'ev_success')?.values.tags).toEqual([
            'vip',
            'sale_src_xo',
            'sale_src_site',
        ]);
        expect(record(payloads, 'call')?.values.tags).toEqual(['vip']);
    });

    it('обычные признаки на финале остаются, кроме признаков с типом sale', () => {
        const payloads = build(makeCtx({ tags: ['vip', 'webinar'] }));

        expect(record(payloads, 'call')?.values.tags).toEqual([
            'vip',
            'webinar',
        ]);
        expect(record(payloads, 'ev_success')?.values.tags).toEqual(['vip']);
    });

    it('отказ: обычные признаки без признаков с типом sale; источников нет', () => {
        const payloads = build(
            makeCtx({
                workStatus: 'fail',
                tags: ['vip', 'webinar'],
                sources: ['sale_src_xo'],
            }),
        );

        expect(record(payloads, 'ev_fail')?.values.tags).toEqual(['vip']);
        expect(allTags(payloads)).not.toContain('sale_src_xo');
    });

    it('чистый источник в report.tags не встаёт ни на звонок, ни на финал', () => {
        const payloads = build(makeCtx({ tags: ['sale_src_xo', 'vip'] }));

        expect(allTags(payloads)).not.toContain('sale_src_xo');
    });

    it('признак с двумя ролями: у презентации — признак, у «Продажи» — только если выбран источником', () => {
        const asSign = build(
            makeCtx({
                eventType: 'presentation',
                presentationDone: true,
                tags: ['law_forum'],
            }),
        );
        expect(record(asSign, 'presentation')?.values.tags).toEqual([
            'law_forum',
        ]);
        expect(record(asSign, 'ev_success')?.values.tags).toBeUndefined();

        const asSource = build(
            makeCtx({
                eventType: 'presentation',
                presentationDone: true,
                sources: ['law_forum'],
            }),
        );
        expect(record(asSource, 'presentation')?.values.tags).toBeUndefined();
        expect(record(asSource, 'ev_success')?.values.tags).toEqual([
            'law_forum',
        ]);
    });

    it('быстрый итог без дела (типа события нет): источники всё равно на финале', () => {
        const payloads = build(
            makeCtx({ eventType: null, sources: ['sale_src_xo'] }),
        );

        expect(record(payloads, 'ev_success')?.values.tags).toEqual([
            'sale_src_xo',
        ]);
    });

    it('не продажа: источников нет ни на звонке, ни на плане', () => {
        const ctx = makeCtx({
            workStatus: 'inJob',
            planType: 'warm',
            sources: ['sale_src_xo'],
        });
        const payloads = build(ctx);

        expect(reportSaleSources(ctx)).toEqual([]);
        expect(record(payloads, 'call', 'plan')).toBeDefined();
        expect(allTags(payloads)).not.toContain('sale_src_xo');
    });

    it('коды вне каталога и не-источники в sale.sources отбрасываются', () => {
        expect(
            reportSaleSources(
                makeCtx({ sources: ['unknown', 'vip', 'sale_src_xo'] }),
            ),
        ).toEqual(['sale_src_xo']);
    });
});

describe('источники продажи: поле основной сделки', () => {
    const portalWith = (fieldId: string) =>
        ({
            getDealFieldBitrixIdByCode: (code: string) =>
                code === 'op_sale_source' ? fieldId : '',
        }) as unknown as PortalModel;

    it('поле установлено — коды через запятую в его UF-имя', () => {
        expect(
            saleSourceDealFields(portalWith('UF_CRM_OP_SALE_SOURCE'), [
                'law_forum',
                'sale_src_xo',
            ]),
        ).toEqual({ UF_CRM_OP_SALE_SOURCE: 'law_forum,sale_src_xo' });
    });

    it('пустой список — очистка поля', () => {
        expect(
            saleSourceDealFields(portalWith('UF_CRM_OP_SALE_SOURCE'), []),
        ).toEqual({ UF_CRM_OP_SALE_SOURCE: '' });
    });

    it('поля на портале нет — ничего не пишем', () => {
        expect(saleSourceDealFields(portalWith(''), ['sale_src_xo'])).toEqual(
            {},
        );
    });
});
