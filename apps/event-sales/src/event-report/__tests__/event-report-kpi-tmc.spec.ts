import { EventReportContext } from '../services/context/event-report.context';
import { EventReportKpiPayloadBuilder } from '../services/kpi-list/event-report-kpi-payload.builder';
import { DealFlowResult } from '../services/deal/event-report-deal-flow.service';

/**
 * KPI в режиме «Менеджер ТМЦ» — как в легаси-сервисе ТМЦ: отчёт по
 * презентационной задаче не пишется вовсе (презентацию считает менеджер
 * ОП), записей о проведении у ТМЦ нет; план и обычный отчёт — как у всех, с
 * привязкой к ТМЦ-сделке, а план презентации — ещё и уникальная заявка.
 * Проведённую по заявке презентацию отчёт менеджера ОП засчитывает и ТМЦ.
 */
const NOW = new Date('2026-11-02T09:00:00.000Z');

const makeCtx = (over: Record<string, unknown> = {}): EventReportContext =>
    new EventReportContext(
        {
            domain: 'gsr.bitrix24.ru',
            departament: { mode: { id: 2, code: 'tmc', name: 'ТМЦ' } },
            currentTask: {
                id: 1,
                eventType: 'presentation',
                name: 'Демо СПС',
                ufCrmTask: ['CO_431', 'D_500'],
            },
            report: {
                resultStatus: 'result',
                description: 'Презентация прошла',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: { current: { code: 'warm', name: 'Звонок' } },
                name: 'Перезвонить',
                deadline: '2026-11-05T12:00:00',
                responsibility: { ID: 251 },
                createdBy: { ID: 251 },
            },
            presentation: {
                count: { company: 0, smart: 0, deal: 0 },
                isPresentationDone: true,
                isUnplannedPresentation: false,
            },
            ...over,
        } as never,
        {
            getTimezone: () => 'Europe/Moscow',
            getEntityFieldByCode: () => undefined,
        } as never,
        {
            entityType: 'company',
            entityId: 431,
            company: { ID: '431' },
            lead: null,
            currentBaseDeal: { ID: '500' },
            currentPresDeal: null,
        } as never,
        NOW,
    );

const deals: DealFlowResult = {
    baseDealId: '500',
    newPlanPresDealId: null,
    newUnplannedPresDealId: null,
};

const portal = { getEntityFieldByCode: () => undefined } as never;

const build = (ctx: EventReportContext) =>
    new EventReportKpiPayloadBuilder(portal, ctx, deals).buildAll();

const scenarios = (ctx: EventReportContext): string[] =>
    build(ctx).map(payload => payload.scenario ?? '');

const uniqueKeys = (ctx: EventReportContext): string[] =>
    build(ctx).flatMap(row => (row.dedup ? [row.dedup.key] : []));

describe('KPI в режиме ТМЦ', () => {
    it('отчёт по презентационной задаче ТМЦ — ни отчётной, ни презентационных записей, только план', () => {
        expect(scenarios(makeCtx())).toEqual(['plan']);
    });

    it('тот же отчёт в режиме отдела продаж даёт презентационные записи', () => {
        const sales = scenarios(
            makeCtx({
                departament: {
                    mode: {
                        id: 1,
                        code: 'sales',
                        name: 'Менеджер по продажам',
                    },
                },
            }),
        );
        expect(sales).toContain('presentation_done');
        expect(sales).toContain('plan');
        expect(sales).not.toContain('report');
    });

    it('обычный звонок ТМЦ: отчётная запись с привязкой к ТМЦ-сделке и план', () => {
        const ctx = makeCtx({
            currentTask: {
                id: 1,
                eventType: 'warm',
                name: 'Первый контакт',
                ufCrmTask: ['CO_431', 'D_500'],
            },
            presentation: {
                count: { company: 0, smart: 0, deal: 0 },
                isPresentationDone: false,
                isUnplannedPresentation: false,
            },
        });
        const payloads = new EventReportKpiPayloadBuilder(
            {} as never,
            ctx,
            deals,
        ).buildAll();

        expect(payloads.map(payload => payload.scenario)).toEqual([
            'report',
            'plan',
        ]);
        const crm = Object.values(payloads[0].values.crm ?? {});
        expect(crm).toContain('D_500');
        expect(crm).toContain('CO_431');
    });

    it('недозвон по презентационной задаче ТМЦ тоже не пишется (легаси без исключения для недозвона)', () => {
        const ctx = makeCtx({
            report: {
                resultStatus: null,
                isNoCall: true,
                description: 'Недозвон',
                workStatus: { current: { code: 'inJob' } },
                noresultReason: { current: { code: 'nopickup' } },
            },
            plan: { isPlanned: false, isActive: false },
            presentation: {
                count: { company: 0, smart: 0, deal: 0 },
                isPresentationDone: false,
                isUnplannedPresentation: false,
            },
        });
        expect(scenarios(ctx)).toEqual([]);
    });

    it('подана заявка на презентацию — уникальный план с id сделки ТМЦ', () => {
        const ctx = makeCtx({
            currentTask: { id: 1, eventType: 'warm', name: 'Звонок' },
            report: {
                resultStatus: 'result',
                contact: { ID: 77 },
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: {
                    current: { code: 'presentation', name: 'Презентация' },
                },
                name: 'Показать систему',
                deadline: '2026-11-05T12:00:00',
                responsibility: { ID: 611 },
                createdBy: { ID: 611 },
            },
            presentation: { isPresentationDone: false },
        });

        expect(uniqueKeys(ctx)).toEqual(['431_500_plan', '431_500_ 77_plan']);
    });
});

describe('Презентация по заявке ТМЦ: отчёт менеджера ОП', () => {
    const heldCtx = (
        over: Record<string, unknown> = {},
        tmcDeal: Record<string, unknown> | null = {
            ID: '900',
            ASSIGNED_BY_ID: '611',
        },
    ): EventReportContext => {
        const ctx = makeCtx({
            departament: { mode: { id: 1, code: 'sales', name: 'ОП' } },
            report: {
                resultStatus: 'result',
                description: 'Показали',
                contact: { ID: 77 },
                workStatus: { current: { code: 'inJob' } },
            },
            ...over,
        });
        Object.defineProperty(ctx, 'currentTmcFromPresentation', {
            value: tmcDeal,
        });
        return ctx;
    };
    const tmcRows = (ctx: EventReportContext) =>
        build(ctx).filter(row => row.values.responsible === 611);

    it('ТМЦ получает копию: обычную и уникальные с хвостом сотрудника', () => {
        const rows = tmcRows(heldCtx());

        expect(rows.map(row => row.dedup?.key ?? 'обычная')).toEqual([
            'обычная',
            '431_500_done_611',
            '431_500_ 77_done_611',
        ]);
        for (const row of rows) {
            expect(row.values).toMatchObject({ author: 611, su: 251 });
            expect(row.values.manager_comment).toContain(
                'Презентация по заявке ТМЦ: Показали',
            );
        }
    });

    it('строки самого менеджера ОП не меняются', () => {
        const strip = (rows: ReturnType<typeof build>) =>
            rows.filter(row => row.values.responsible !== 611);

        expect(strip(build(heldCtx()))).toEqual(build(heldCtx({}, null)));
    });

    it('презентация не состоялась — ТМЦ ничего не засчитано', () => {
        const ctx = heldCtx({
            report: {
                resultStatus: 'noresult',
                workStatus: { current: { code: 'inJob' } },
            },
        });
        expect(tmcRows(ctx)).toEqual([]);
    });

    it('в сделке ТМЦ назван сам менеджер ОП — чужого не засчитываем', () => {
        const ctx = heldCtx({}, { ID: '900', ASSIGNED_BY_ID: '251' });
        expect(build(ctx)).toEqual(build(heldCtx({}, null)));
    });
});

describe('Отметка «презентация проведена» в режиме ТМЦ', () => {
    it('не действует: форма ставит её сама, а проводит менеджер ОП', () => {
        expect(makeCtx().isPresentationDone).toBe(false);
    });

    it('в режиме отдела продаж действует', () => {
        const ctx = makeCtx({
            departament: { mode: { id: 1, code: 'sales', name: 'ОП' } },
        });
        expect(ctx.isPresentationDone).toBe(true);
    });
});
