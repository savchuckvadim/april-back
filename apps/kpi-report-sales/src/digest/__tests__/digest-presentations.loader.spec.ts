import { DigestPresentationsLoader } from '../use-cases/digest-presentations.loader';
import { resolveDigestDealFields } from '../lib/digest-deal-fields.util';
import { portalModelMock } from './digest-list-fields.fixture';
import { DEAL_PORTAL } from './digest-deal-portal.fixture';
import { FakeDealsBitrix, presDeal } from './digest-fake-deals.fixture';

/**
 * Загрузчик презентаций дня: четыре выборки сделок «ОП Презентации»
 * (объединение по ID, отсев чужой воронки), продажи дня с их презентациями,
 * комплект и сумма с основной сделки, товарные строки, названия. Списки —
 * без подсчёта total (курсор `>ID`, `start: -1`), первые страницы — одной
 * пачкой. Равенство с прежним путём — digest-presentations.equivalence.spec.
 */

const DAY = '2026-10-14';

/** Команды `crm.deal.list` по спискам дня (не по ID). */
const listCommands = (bitrix: FakeDealsBitrix) =>
    bitrix.commands.filter(
        ([, method, params]) =>
            method === 'crm.deal.list' &&
            !Array.isArray((params.filter as Record<string, unknown>).ID),
    );

describe('DigestPresentationsLoader', () => {
    const fields = resolveDigestDealFields(
        portalModelMock(DEAL_PORTAL) as never,
    );

    it('объединяет выборки по ID, отсеивает чужую воронку и «прочие», заполняет основную сделку и названия', async () => {
        const bitrix = new FakeDealsBitrix({
            lists: {
                plan: [presDeal(501), presDeal(777, { CATEGORY_ID: '99' })],
                done: [presDeal(501)],
                created: [
                    presDeal(502, {
                        STAGE_ID: 'C12:PLAN',
                        DATE_CREATE: '2026-10-14T09:30:00+03:00',
                        UF_CRM_LAST_PRES_PLAN_DATE: '2026-10-14T09:30:00+03:00',
                        UF_CRM_NEXT_PRES_PLAN_DATE: '2026-10-20T10:00:00+03:00',
                        UF_CRM_LAST_PRES_DONE_DATE: null,
                        MOVED_TIME: '2026-10-14T09:30:00+03:00',
                        COMPANY_ID: '0',
                        LEAD_ID: '55',
                        UF_CRM_TO_BASE_SALES: null,
                    }),
                ],
                moved: [
                    presDeal(503, {
                        STAGE_ID: 'C12:PLAN',
                        UF_CRM_NEXT_PRES_PLAN_DATE: '2026-10-25T10:00:00+03:00',
                        UF_CRM_LAST_PRES_DONE_DATE: null,
                    }),
                ],
            },
            deals: [
                {
                    ID: '267683',
                    TITLE: 'Ромашка — Гарант',
                    OPPORTUNITY: '144000',
                    UF_CRM_1684145200: 'Юрист Максимум',
                },
            ],
            productRows: {
                '267683': [
                    { productName: 'Юрист Максимум' },
                    { productName: 'Юрист Максимум' },
                ],
            },
            companies: [{ ID: '38947', TITLE: 'ООО Ромашка' }],
            leads: [{ ID: '55', TITLE: 'Лид с сайта' }],
        });
        const fieldsNoBase = { ...fields, baseCategoryId: null };

        const result = await new DigestPresentationsLoader(
            bitrix.api as never,
            fieldsNoBase,
        ).load(DAY);

        expect(result.items.map(item => [item.dealId, item.dayStatus])).toEqual(
            [
                [501, 'held'],
                [502, 'plannedNext'],
            ],
        );
        const held = result.items[0];
        expect(held.company).toEqual({ id: 38947, title: 'ООО Ромашка' });
        expect(held.baseDeal).toEqual({
            id: 267683,
            title: 'Ромашка — Гарант',
        });
        expect(held.complectName).toBe('Юрист Максимум');
        expect(held.complectSource).toBe('base');
        expect(held.sum).toBe(144000);
        expect(held.productNames).toEqual(['Юрист Максимум']);
        expect(result.items[1].lead).toEqual({ id: 55, title: 'Лид с сайта' });
        expect(result.warnings).toEqual([
            'Воронка «ОП Основная» не настроена — продажи дня недоступны.',
        ]);
        // Все четыре выборки — с воронкой презентаций, одной пачкой, без
        // подсчёта total; одиночных вызовов нет.
        const presCommands = listCommands(bitrix);
        expect(presCommands).toHaveLength(4);
        expect(
            presCommands.every(
                ([, , params]) =>
                    (params.filter as Record<string, unknown>).CATEGORY_ID ===
                        '12' && params.start === -1,
            ),
        ).toBe(true);
        expect(bitrix.calls).toEqual([]);
        // Основная сделка и названия — одной пачкой; строки основной не из
        // списков дня — после неё, когда она нашлась и стала владельцем.
        expect(bitrix.batches).toHaveLength(3);
        expect(bitrix.batches[1]).toEqual(['base_0', 'co_0', 'l_0']);
        expect(bitrix.batches[2]).toEqual(['rows_267683']);
    });

    it('продажи дня с презентациями по to_base_sales (ID и D_ID)', async () => {
        const bitrix = new FakeDealsBitrix({
            lists: {
                sales: [
                    {
                        ID: '267683',
                        TITLE: 'Ромашка — Гарант',
                        CATEGORY_ID: '0',
                        ASSIGNED_BY_ID: '2077',
                        CLOSEDATE: '2026-10-14T00:00:00+03:00',
                        OPPORTUNITY: '144000',
                        COMPANY_ID: '38947',
                    },
                ],
                salePres: [
                    presDeal(501),
                    presDeal(600, { UF_CRM_TO_BASE_SALES: 'D_999' }),
                ],
            },
            productRows: { '267683': [{ productName: 'Юрист Максимум' }] },
            companies: [{ ID: '38947', TITLE: 'ООО Ромашка' }],
        });

        const result = await new DigestPresentationsLoader(
            bitrix.api as never,
            fields,
        ).load(DAY);

        expect(result.sales).toHaveLength(1);
        const sale = result.sales[0];
        expect(sale.complectName).toBe('Юрист Максимум');
        expect(sale.company?.title).toBe('ООО Ромашка');
        expect(sale.presentations.map(p => p.dealId)).toEqual([501]);
        const salePres = listCommands(bitrix).find(
            ([, , params]) =>
                'UF_CRM_TO_BASE_SALES' in
                (params.filter as Record<string, unknown>),
        );
        expect(
            (salePres?.[2].filter as Record<string, unknown>)
                .UF_CRM_TO_BASE_SALES,
        ).toEqual(['267683', 'D_267683']);
        expect(result.warnings).toEqual([]);
    });

    it('без воронок — пусто с предупреждениями, ни одного обращения', async () => {
        const bitrix = new FakeDealsBitrix({ lists: {} });
        const loader = new DigestPresentationsLoader(bitrix.api as never, {
            ...fields,
            presCategoryId: null,
            baseCategoryId: null,
        });

        const result = await loader.load(DAY);

        expect(result.items).toEqual([]);
        expect(result.warnings).toHaveLength(2);
        expect(bitrix.requests()).toBe(0);
        expect(loader.stats).toEqual({ requests: 0, cached: 0 });
    });
});
