import { EventReportContext } from '../services/context/event-report.context';
import { EventReportKpiPayloadBuilder } from '../services/kpi-list/event-report-kpi-payload.builder';
import { DealFlowResult } from '../services/deal/event-report-deal-flow.service';
import {
    isTakenToWorkReport,
    NO_KPI_SIGNS,
    resolveEventReportKpiSigns,
} from '../services/kpi-list/event-report-kpi-signs';
import type { KpiEventPayload } from '../../shared/kpi-list-flow/type/kpi-event-payload.type';

/**
 * Признаки события и тип клиента в записях KPI и «ОП История» (задача
 * «Отчёт alfacentr», 10.12.2026): ручные признаки — только из каталога
 * портала и только на записях о состоявшемся событии подходящего типа;
 * «Взят в работу» — сервер сам, когда отчёт по холодной работе создаёт
 * основную сделку; тип клиента — снимок на каждой записи отчёта.
 */
const NOW = new Date('2026-12-10T09:00:00.000Z');

const LAW_FORUM = {
    code: 'law_forum',
    title: 'Юрфорум',
    types: ['presentation'],
};
const ANY_EVENT = { code: 'vip', title: 'VIP', types: [] };

const makePortal = () => ({ getTimezone: () => 'Europe/Moscow' });

const deals: DealFlowResult = {
    baseDealId: null,
    newPlanPresDealId: null,
    newUnplannedPresDealId: null,
};

interface CtxOver {
    eventType?: string;
    tags?: string[];
    presentationDone?: boolean;
    currentPresDeal?: { ID: string } | null;
    currentBaseDeal?: { ID: string } | null;
    workStatus?: string;
    resultStatus?: string;
    planType?: string | null;
    entityType?: string;
}

const makeCtx = (over: CtxOver = {}) =>
    new EventReportContext(
        {
            currentTask: { eventType: over.eventType ?? 'warm' },
            presentation: {
                isPresentationDone: over.presentationDone ?? false,
            },
            report: {
                resultStatus: over.resultStatus ?? 'result',
                workStatus: {
                    current: { code: over.workStatus ?? 'inJob' },
                },
                tags: over.tags,
            },
            plan:
                over.planType === null
                    ? { isActive: false }
                    : {
                          isActive: true,
                          isPlanned: true,
                          type: {
                              current: { code: over.planType ?? 'warm' },
                          },
                          deadline: '17.12.2026 10:00:00',
                      },
        } as never,
        makePortal() as never,
        {
            entityType: over.entityType ?? 'company',
            entityId: 700,
            currentPresDeal: over.currentPresDeal ?? null,
            currentBaseDeal: over.currentBaseDeal ?? null,
        } as never,
        NOW,
    );

const build = (ctx: EventReportContext): KpiEventPayload[] =>
    new EventReportKpiPayloadBuilder(
        makePortal() as never,
        ctx,
        deals,
    ).buildAll();

const find = (
    payloads: KpiEventPayload[],
    eventType: string,
    action: string,
): KpiEventPayload | undefined =>
    payloads.find(
        p =>
            p.items.event_type === eventType && p.items.event_action === action,
    );

describe('EventReportKpiPayloadBuilder — признаки события', () => {
    it('презентация с отмеченным «Юрфорумом» — признак на записи «состоялась», не на плане', () => {
        const ctx = makeCtx({
            eventType: 'presentation',
            presentationDone: true,
            currentPresDeal: { ID: '77' },
            currentBaseDeal: { ID: '50' },
            tags: ['law_forum'],
        });
        ctx.setKpiSigns({ tagCatalog: [LAW_FORUM], clientType: null });

        const payloads = build(ctx);

        expect(find(payloads, 'presentation', 'done')?.values.tags).toEqual([
            'law_forum',
        ]);
        expect(find(payloads, 'call', 'plan')?.values.tags).toBeUndefined();
    });

    it('уникальные презентации наследуют признак своей записи', () => {
        const ctx = makeCtx({
            eventType: 'presentation',
            presentationDone: true,
            currentPresDeal: { ID: '77' },
            currentBaseDeal: { ID: '50' },
            tags: ['law_forum'],
        });
        ctx.setKpiSigns({ tagCatalog: [LAW_FORUM], clientType: null });
        const payloads = new EventReportKpiPayloadBuilder(
            makePortal() as never,
            ctx,
            { ...deals, baseDealId: '50' },
        ).buildAll();

        const uniq = payloads.find(
            p => p.items.event_type === 'presentation_uniq',
        );
        expect(uniq?.values.tags).toEqual(['law_forum']);
    });

    it('признак не своего типа события не пишется', () => {
        const ctx = makeCtx({ eventType: 'warm', tags: ['law_forum', 'vip'] });
        ctx.setKpiSigns({
            tagCatalog: [LAW_FORUM, ANY_EVENT],
            clientType: null,
        });

        expect(find(build(ctx), 'call', 'done')?.values.tags).toEqual(['vip']);
    });

    it('кода нет в каталоге портала — отбрасывается', () => {
        const ctx = makeCtx({ eventType: 'warm', tags: ['unknown', 'vip'] });
        ctx.setKpiSigns({ tagCatalog: [ANY_EVENT], clientType: null });

        expect(find(build(ctx), 'call', 'done')?.values.tags).toEqual(['vip']);
    });

    it('каталог не задан — ручные признаки не пишутся', () => {
        const ctx = makeCtx({ eventType: 'warm', tags: ['vip'] });

        expect(find(build(ctx), 'call', 'done')?.values.tags).toBeUndefined();
    });

    it('спонтанная презентация: признак презентации на обеих её записях', () => {
        const ctx = makeCtx({
            eventType: 'warm',
            presentationDone: true,
            currentBaseDeal: { ID: '50' },
            tags: ['law_forum'],
        });
        ctx.setKpiSigns({ tagCatalog: [LAW_FORUM], clientType: null });
        const payloads = build(ctx);

        expect(find(payloads, 'presentation', 'plan')?.values.tags).toEqual([
            'law_forum',
        ]);
        expect(find(payloads, 'presentation', 'done')?.values.tags).toEqual([
            'law_forum',
        ]);
        // Сам звонок — не презентация.
        expect(find(payloads, 'call', 'done')?.values.tags).toBeUndefined();
    });
});

describe('EventReportKpiPayloadBuilder — «Взят в работу»', () => {
    it('ХО «в работе» без основной сделки — признак на записи «состоялся»', () => {
        const payloads = build(makeCtx({ eventType: 'xo' }));

        expect(find(payloads, 'xo', 'done')?.values.tags).toEqual([
            'taken_to_work',
        ]);
        // На план следующего события автоматический признак не ставится.
        expect(find(payloads, 'call', 'plan')?.values.tags).toBeUndefined();
    });

    it('заявка и входящий лид — тоже холодная работа', () => {
        expect(
            find(build(makeCtx({ eventType: 'xoRequest' })), 'site', 'done')
                ?.values.tags,
        ).toEqual(['taken_to_work']);
        expect(
            find(build(makeCtx({ eventType: 'xoLead' })), 'come_call', 'done')
                ?.values.tags,
        ).toEqual(['taken_to_work']);
    });

    it('основная сделка уже есть, по ХО назначен звонок — тоже «взят в работу»', () => {
        const ctx = makeCtx({ eventType: 'xo', currentBaseDeal: { ID: '50' } });
        expect(isTakenToWorkReport(ctx)).toBe(true);
        expect(find(build(ctx), 'xo', 'done')?.values.tags).toEqual([
            'taken_to_work',
        ]);
    });

    it('«отложено» с планом — «взят в работу» (та же работа на большой срок)', () => {
        expect(
            isTakenToWorkReport(
                makeCtx({ eventType: 'xo', workStatus: 'setAside' }),
            ),
        ).toBe(true);
    });

    it('без запланированного следующего события — нет', () => {
        expect(
            isTakenToWorkReport(makeCtx({ eventType: 'xo', planType: null })),
        ).toBe(false);
    });

    it('недозвон — нет', () => {
        expect(
            isTakenToWorkReport(
                makeCtx({ eventType: 'xo', resultStatus: 'noresult' }),
            ),
        ).toBe(false);
    });

    it('отказ, тёплый звонок, лид без сделок — нет', () => {
        expect(
            isTakenToWorkReport(
                makeCtx({ eventType: 'xo', workStatus: 'fail' }),
            ),
        ).toBe(false);
        expect(isTakenToWorkReport(makeCtx({ eventType: 'warm' }))).toBe(false);
        expect(
            isTakenToWorkReport(
                makeCtx({ eventType: 'xo', entityType: 'lead' }),
            ),
        ).toBe(false);
    });

    it('ручной признак и автоматический — вместе', () => {
        const ctx = makeCtx({ eventType: 'xo', tags: ['vip'] });
        ctx.setKpiSigns({ tagCatalog: [ANY_EVENT], clientType: null });

        expect(find(build(ctx), 'xo', 'done')?.values.tags).toEqual([
            'vip',
            'taken_to_work',
        ]);
    });
});

describe('EventReportKpiPayloadBuilder — тип клиента', () => {
    it('тип клиента — на каждой записи отчёта', () => {
        const ctx = makeCtx({ eventType: 'warm' });
        ctx.setKpiSigns({ tagCatalog: [], clientType: 'commerc' });
        const payloads = build(ctx);

        expect(payloads.length).toBeGreaterThan(1);
        for (const payload of payloads) {
            expect(payload.values.client_type).toBe('commerc');
        }
    });

    it('без снимка — поля нет', () => {
        const ctx = makeCtx({ eventType: 'warm' });
        expect(ctx.kpiSigns).toBe(NO_KPI_SIGNS);
        expect(build(ctx).every(p => p.values.client_type === undefined)).toBe(
            true,
        );
    });
});

describe('resolveEventReportKpiSigns', () => {
    const ITEMS = [
        { code: 'state', bitrixId: 11 },
        { code: 'commerc', bitrixId: 12 },
    ];
    const portal = {
        getTimezone: () => 'Europe/Moscow',
        getEntityFieldByCode: (entity: string) => ({
            bitrixId: `CT_${entity.toUpperCase()}`,
            // У сущностей id вариантов разные — сравнение только по коду.
            items: ITEMS.map(item => ({
                ...item,
                bitrixId:
                    entity === 'lead' ? item.bitrixId + 100 : item.bitrixId,
            })),
        }),
        getFieldBitrixId: (field: { bitrixId: string }) =>
            `UF_CRM_${field.bitrixId}`,
    };
    const ctxWith = (init: Record<string, unknown>) =>
        new EventReportContext(
            { report: {} } as never,
            portal as never,
            { entityType: 'company', entityId: 1, ...init } as never,
            NOW,
        );

    it('компания важнее сделки и лида', () => {
        const ctx = ctxWith({
            company: { UF_CRM_CT_COMPANY: '11' },
            currentBaseDeal: { UF_CRM_CT_DEAL: '12' },
            lead: { UF_CRM_CT_LEAD: '112' },
        });
        expect(resolveEventReportKpiSigns(ctx, []).clientType).toBe('state');
    });

    it('у компании пусто — сделка, без неё — лид', () => {
        expect(
            resolveEventReportKpiSigns(
                ctxWith({
                    company: { UF_CRM_CT_COMPANY: '' },
                    currentBaseDeal: { UF_CRM_CT_DEAL: '12' },
                }),
                [],
            ).clientType,
        ).toBe('commerc');
        expect(
            resolveEventReportKpiSigns(
                ctxWith({ company: null, lead: { UF_CRM_CT_LEAD: '111' } }),
                [],
            ).clientType,
        ).toBe('state');
    });

    it('сделка запуска, когда основной нет', () => {
        const ctx = ctxWith({
            ownerDeal: { UF_CRM_CT_DEAL: '11' },
            currentBaseDeal: null,
        });
        expect(resolveEventReportKpiSigns(ctx, []).clientType).toBe('state');
    });

    it('нигде не задан — null; каталог передаётся как есть', () => {
        const signs = resolveEventReportKpiSigns(ctxWith({}), [LAW_FORUM]);
        expect(signs).toEqual({ tagCatalog: [LAW_FORUM], clientType: null });
    });
});
