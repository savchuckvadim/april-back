import type { IsoDate } from '../../shared/lib/month-segments.util';
import { resolveDigestDealFields } from '../lib/digest-deal-fields.util';
import type { DigestPresentationsPartition } from '../types/digest-presentations.type';
import { DigestPresentationsLoader } from '../use-cases/digest-presentations.loader';
import { DEAL_PORTAL } from './digest-deal-portal.fixture';
import {
    FakeDealsBitrix,
    memoryRefsStore,
    presDeal,
    type FakeDealsData,
    type FakeRow,
} from './digest-fake-deals.fixture';
import { portalModelMock } from './digest-list-fields.fixture';
import { LegacyDigestPresentationsLoader } from './legacy/digest-presentations.legacy';

/**
 * «Старый путь = новый»: на одних и тех же ответах Битрикса новый загрузчик
 * презентаций (курсор без total, первые страницы одной пачкой, основные
 * сделки и названия одной пачкой, кэш справочников) даёт ровно те же
 * презентации, продажи, суммы, комплекты и признак обрезки, что эталон
 * прежнего пути. Плюс — сколько обращений к Битриксу было и стало.
 */

const DAY = '2026-10-14' as IsoDate;
const fields = resolveDigestDealFields(portalModelMock(DEAL_PORTAL) as never);

const range = (from: number, count: number): number[] =>
    Array.from({ length: count }, (_, index) => from + index);

/** Партиция без момента сборки — единственное, что обязано различаться. */
const comparable = (partition: DigestPresentationsPartition) => ({
    ...partition,
    builtAt: '',
});

async function bothPaths(data: FakeDealsData, dealFields = fields) {
    const legacyBitrix = new FakeDealsBitrix(data);
    const legacy = await new LegacyDigestPresentationsLoader(
        legacyBitrix.api as never,
        dealFields,
    ).load(DAY);
    const nextBitrix = new FakeDealsBitrix(data);
    const loader = new DigestPresentationsLoader(
        nextBitrix.api as never,
        dealFields,
    );
    const next = await loader.load(DAY);
    return { legacy, next, legacyBitrix, nextBitrix, loader };
}

/** Примерный день: выборки до 50 сделок, 5 продаж, 25 сделок с товарами. */
function typicalDay(): FakeDealsData {
    const base = (id: number): FakeRow => ({
        ID: String(id),
        TITLE: `Основная ${id}`,
        OPPORTUNITY: String(10_000 * (id - 8990)),
        UF_CRM_1684145200: id % 2 ? `Комплект ${id}` : '',
        DATE_MODIFY: '2026-10-13T15:00:00+03:00',
    });
    const pres = (id: number): FakeRow =>
        presDeal(id, {
            COMPANY_ID: String(600 + (id % 35)),
            OPPORTUNITY: id % 5 === 0 ? '50000' : '0',
            UF_CRM_1684145200: id % 5 === 0 ? 'Свой комплект' : '',
            UF_CRM_TO_BASE_SALES: String(9000 + (id % 8)),
            STAGE_ID: id % 3 === 0 ? 'C12:PLAN' : 'C12:WON',
        });
    const sales = range(8000, 5).map(id => ({
        ID: String(id),
        TITLE: `Продажа ${id}`,
        CATEGORY_ID: '0',
        ASSIGNED_BY_ID: '2077',
        CLOSEDATE: '2026-10-14T00:00:00+03:00',
        DATE_MODIFY: '2026-10-14T12:00:00+03:00',
        OPPORTUNITY: '144000',
        COMPANY_ID: '38947',
        CONTACT_ID: String(70 + (id % 3)),
    }));
    return {
        lists: {
            plan: range(1000, 30).map(pres),
            done: range(1010, 20).map(pres),
            created: range(1040, 5).map(pres),
            moved: range(1020, 25).map(pres),
            sales,
            salePres: range(5000, 5).map(id =>
                presDeal(id, { UF_CRM_TO_BASE_SALES: String(8000 + (id % 5)) }),
            ),
        },
        deals: range(9000, 8).map(base),
        companies: [
            { ID: '38947', TITLE: 'ООО Ромашка' },
            ...range(600, 35).map(id => ({
                ID: String(id),
                TITLE: `Ко ${id}`,
            })),
        ],
        contacts: range(70, 3).map(id => ({
            ID: String(id),
            NAME: 'Иван',
            LAST_NAME: `К${id}`,
        })),
        productRows: Object.fromEntries(
            [...range(9000, 8), ...range(8000, 5), ...range(1000, 45)].map(
                id => [String(id), [{ productName: `Товар ${id}` }]],
            ),
        ),
    };
}

/** Большой день: выборки на несколько страниц, 30 продаж, >50 компаний. */
function bigDay(): FakeDealsData {
    const typical = typicalDay();
    const pres = (id: number): FakeRow =>
        presDeal(id, {
            COMPANY_ID: String(700 + (id % 90)),
            UF_CRM_TO_BASE_SALES: String(9000 + (id % 8)),
            STAGE_ID: ['C12:WON', 'C12:PLAN', 'C12:APOLOGY', 'C12:LOSE'][
                id % 4
            ],
        });
    return {
        ...typical,
        lists: {
            plan: range(1000, 130).map(pres),
            done: [...range(1000, 60), ...range(2000, 10)].map(pres),
            created: range(3000, 5).map(pres),
            moved: [...range(1100, 50), ...range(4000, 61)].map(pres),
            sales: range(8000, 30).map(id => ({
                ID: String(id),
                TITLE: `Продажа ${id}`,
                CATEGORY_ID: '0',
                CLOSEDATE: '2026-10-14T00:00:00+03:00',
                OPPORTUNITY: String(1000 * (id - 7990)),
                COMPANY_ID: String(500 + (id % 30)),
            })),
            salePres: range(5000, 60).map(id =>
                presDeal(id, {
                    UF_CRM_TO_BASE_SALES:
                        id % 2
                            ? String(8000 + (id % 30))
                            : `D_${8000 + (id % 30)}`,
                }),
            ),
        },
        companies: [...range(500, 30), ...range(700, 90)].map(id => ({
            ID: String(id),
            TITLE: `Компания ${id}`,
        })),
    };
}

describe('Презентации дня: старый путь = новый', () => {
    it('прежний сценарий: объединение выборок, чужая воронка, основная сделка, названия', async () => {
        const data: FakeDealsData = {
            lists: {
                plan: [presDeal(501), presDeal(777, { CATEGORY_ID: '99' })],
                done: [presDeal(501)],
                created: [
                    presDeal(502, {
                        STAGE_ID: 'C12:PLAN',
                        DATE_CREATE: '2026-10-14T09:30:00+03:00',
                        UF_CRM_NEXT_PRES_PLAN_DATE: '2026-10-20T10:00:00+03:00',
                        UF_CRM_LAST_PRES_DONE_DATE: null,
                        COMPANY_ID: '0',
                        LEAD_ID: '55',
                        UF_CRM_TO_BASE_SALES: null,
                    }),
                ],
                moved: [presDeal(503, { STAGE_ID: 'C12:PLAN' })],
            },
            deals: [
                {
                    ID: '267683',
                    TITLE: 'Ромашка — Гарант',
                    OPPORTUNITY: '144000',
                    UF_CRM_1684145200: 'Юрист Максимум',
                },
            ],
            companies: [{ ID: '38947', TITLE: 'ООО Ромашка' }],
            leads: [{ ID: '55', TITLE: 'Лид с сайта' }],
            productRows: { '267683': [{ productName: 'Юрист Максимум' }] },
        };

        const { legacy, next } = await bothPaths(data, {
            ...fields,
            baseCategoryId: null,
        });

        expect(comparable(next)).toEqual(comparable(legacy));
        expect(next.items.length).toBeGreaterThan(0);
    });

    it('примерный день: те же числа, обращений 9 → 3 (списки, одна пачка после них, строки основных сделок)', async () => {
        const { legacy, next, legacyBitrix, nextBitrix, loader } =
            await bothPaths(typicalDay());

        expect(comparable(next)).toEqual(comparable(legacy));
        expect(next.sales).toHaveLength(5);
        expect(next.items.some(item => item.sum > 0)).toBe(true);
        expect(legacyBitrix.requests()).toBe(9);
        expect(nextBitrix.requests()).toBe(3);
        expect(loader.stats).toEqual({ requests: 3, cached: 0 });
        // Первые страницы всех выборок и продаж — одной пачкой, без total.
        expect(nextBitrix.calls).toEqual([]);
        expect(nextBitrix.batches[0]).toEqual([
            'pres0_0',
            'pres1_0',
            'pres2_0',
            'pres3_0',
            'sales_0',
        ]);
        // Презентации продаж, основные сделки, названия и товарные строки
        // сделок из списков — одной пачкой после списков; строки основных
        // сделок (их нет в списках дня) — после неё, у настоящих владельцев.
        expect(nextBitrix.batches).toHaveLength(3);
        const [, details, baseRows] = nextBitrix.batches;
        expect(details.slice(0, 4)).toEqual([
            'salepres0_0',
            'base_0',
            'co_0',
            'c_0',
        ]);
        expect(details.slice(4).every(key => key.startsWith('rows_'))).toBe(
            true,
        );
        expect([...baseRows].sort()).toEqual(
            range(9000, 8)
                .map(id => `rows_${id}`)
                .sort(),
        );
        expect(
            nextBitrix.commands
                .filter(([, method]) => method === 'crm.deal.list')
                .every(([, , params]) => params.start === -1),
        ).toBe(true);
    });

    it('большой день: страницы курсором только у полных выборок, те же числа', async () => {
        const { legacy, next, nextBitrix } = await bothPaths(bigDay());

        expect(comparable(next)).toEqual(comparable(legacy));
        // plan 130 и moved 111 — ещё два раунда, done 70 — ещё один.
        expect(nextBitrix.batches[1]).toEqual([
            'pres0_1',
            'pres1_1',
            'pres3_1',
        ]);
        expect(nextBitrix.batches[2]).toEqual(['pres0_2', 'pres3_2']);
        const cursor = nextBitrix.commands.find(([key]) => key === 'pres0_1');
        expect((cursor?.[2].filter as Record<string, unknown>)['>ID']).toBe(
            1049,
        );
    });

    it.each([
        [2000, false],
        [2001, true],
        [2060, true],
    ])(
        'потолок 2000 сделок, в выборке %i: те же строки, обрезано — %s',
        async (count, truncated) => {
            const data: FakeDealsData = {
                lists: { plan: range(10_000, count).map(id => presDeal(id)) },
            };

            const { legacy, next } = await bothPaths(data, {
                ...fields,
                baseCategoryId: null,
            });

            expect(next.truncated).toBe(truncated);
            expect(comparable(next)).toEqual(comparable(legacy));
        },
    );
});

describe('Презентации дня: кэш справочников', () => {
    it('повторная сборка: товарные строки и названия из кэша, обращений 3 → 2', async () => {
        const data = typicalDay();
        const refs = { domain: 'a.bitrix24.ru', store: memoryRefsStore() };
        const coldBitrix = new FakeDealsBitrix(data);
        const first = new DigestPresentationsLoader(
            coldBitrix.api as never,
            fields,
            { refs: refs as never, closedDay: true },
        );
        const cold = await first.load(DAY);

        const bitrix = new FakeDealsBitrix(data);
        const second = new DigestPresentationsLoader(
            bitrix.api as never,
            fields,
            { refs: refs as never, closedDay: true },
        );
        const warm = await second.load(DAY);

        expect(comparable(warm)).toEqual(comparable(cold));
        // Холодный закрытый день: строки основных сделок — после пачки (их
        // DATE_MODIFY, ключ кэша, приходит той же пачкой) — дочиткой.
        expect(coldBitrix.requests()).toBe(3);
        expect(bitrix.requests()).toBe(2);
        expect(second.stats.cached).toBeGreaterThan(0);
        expect(
            bitrix.commands.some(
                ([, method]) => method === 'crm.item.productrow.list',
            ),
        ).toBe(false);
    });

    it('изменилась сделка (DATE_MODIFY) — её товарные строки перечитываются, остальные из кэша', async () => {
        const data = typicalDay();
        const refs = { domain: 'a.bitrix24.ru', store: memoryRefsStore() };
        await new DigestPresentationsLoader(
            new FakeDealsBitrix(data).api as never,
            fields,
            { refs: refs as never, closedDay: true },
        ).load(DAY);
        const sales = data.lists.sales ?? [];
        sales[0] = { ...sales[0], DATE_MODIFY: '2026-10-15T09:00:00+03:00' };
        data.productRows = {
            ...data.productRows,
            '8000': [{ productName: 'Новый товар' }],
        };

        const bitrix = new FakeDealsBitrix(data);
        const changed = await new DigestPresentationsLoader(
            bitrix.api as never,
            fields,
            { refs: refs as never, closedDay: true },
        ).load(DAY);

        const rowsRead = bitrix.commands
            .filter(([, method]) => method === 'crm.item.productrow.list')
            .map(([key]) => key);
        expect(rowsRead).toEqual(['rows_8000']);
        expect(
            changed.sales.find(sale => sale.dealId === 8000)?.productNames,
        ).toEqual(['Новый товар']);
    });

    it('«Пересчитать» кэш справочников не читает, но пишет', async () => {
        const data = typicalDay();
        const refs = { domain: 'a.bitrix24.ru', store: memoryRefsStore() };
        await new DigestPresentationsLoader(
            new FakeDealsBitrix(data).api as never,
            fields,
            { refs: refs as never, closedDay: true },
        ).load(DAY);
        refs.store.getMany.mockClear();
        refs.store.setMany.mockClear();

        const bitrix = new FakeDealsBitrix(data);
        const loader = new DigestPresentationsLoader(
            bitrix.api as never,
            fields,
            { refs: refs as never, closedDay: true, force: true },
        );
        await loader.load(DAY);

        expect(refs.store.getMany).not.toHaveBeenCalled();
        expect(refs.store.setMany).toHaveBeenCalled();
        expect(loader.stats.cached).toBe(0);
        // Строки основных сделок — после пачки, как у сегодняшнего дня.
        expect(bitrix.requests()).toBe(3);
    });

    it('сегодняшний день: товарные строки не из кэша (запись — да), названия — из кэша', async () => {
        const data = typicalDay();
        const refs = { domain: 'a.bitrix24.ru', store: memoryRefsStore() };
        await new DigestPresentationsLoader(
            new FakeDealsBitrix(data).api as never,
            fields,
            { refs: refs as never },
        ).load(DAY);

        const bitrix = new FakeDealsBitrix(data);
        await new DigestPresentationsLoader(bitrix.api as never, fields, {
            refs: refs as never,
            closedDay: false,
        }).load(DAY);

        const methods = bitrix.commands.map(([, method]) => method);
        expect(methods).toContain('crm.item.productrow.list');
        expect(methods).not.toContain('crm.company.list');
        expect(
            [...refs.store.store.keys()].some(key => key.includes('ref-rows')),
        ).toBe(true);
    });
});
