import type { IsoDate } from '../../shared/lib/month-segments.util';
import { resolveDigestDealFields } from '../lib/digest-deal-fields.util';
import type { DigestPresentationsPartition } from '../types/digest-presentations.type';
import { DigestPresentationsLoader } from '../use-cases/digest-presentations.loader';
import { DEAL_PORTAL } from './digest-deal-portal.fixture';
import {
    FakeDealsBitrix,
    memoryRefsStore,
    presDeal,
    PRODUCT_ROWS_NO_OWNER_ERROR,
    type FakeDealsData,
    type FakeRow,
} from './digest-fake-deals.fixture';
import { portalModelMock } from './digest-list-fields.fixture';
import { LegacyDigestPresentationsLoader } from './legacy/digest-presentations.legacy';

/**
 * «Презентации продаж», основные сделки с названиями и товарные строки
 * сделок из списков дня — ОДНОЙ пачкой после списков (решение 23.12):
 * строки читаются для всех возможных владельцев из списков, чьи показывать —
 * решается после пачки. Строки основных сделок не из списков — после пачки
 * и только у настоящих владельцев: удалённая или слитая основная (ссылка
 * to_base_sales осталась) по `crm.item.productrow.list` отвечает
 * ACCESS_DENIED и уронила бы strict-пачку, прежний путь её строк не просил.
 * Числа те же, что у эталона прежнего пути: своя сделка с комплектом и без,
 * сумма 0, основная с комплектом и суммой и без, основная не нашлась,
 * продажа как основная сделка, потолок 200 сделок с товарами.
 */

const DAY = '2026-10-14' as IsoDate;
const fields = resolveDigestDealFields(portalModelMock(DEAL_PORTAL) as never);
const COMPLECT = 'UF_CRM_1684145200';
const BASE_LINK = 'UF_CRM_TO_BASE_SALES';

const range = (from: number, count: number): number[] =>
    Array.from({ length: count }, (_, index) => from + index);

const comparable = (partition: DigestPresentationsPartition) => ({
    ...partition,
    builtAt: '',
});

const legacyOf = (data: FakeDealsData) =>
    new LegacyDigestPresentationsLoader(
        new FakeDealsBitrix(data).api as never,
        fields,
    ).load(DAY);

async function bothPaths(data: FakeDealsData) {
    const legacy = await legacyOf(data);
    const bitrix = new FakeDealsBitrix(data);
    const next = await new DigestPresentationsLoader(
        bitrix.api as never,
        fields,
    ).load(DAY);
    return { legacy, next, bitrix };
}

/** Презентация дня: свой комплект, своя сумма, основная сделка. */
const pres = (
    id: number,
    own: { complect?: string; sum?: number; base?: number | null },
): FakeRow =>
    presDeal(id, {
        [COMPLECT]: own.complect ?? '',
        OPPORTUNITY: String(own.sum ?? 0),
        [BASE_LINK]: own.base === undefined ? null : String(own.base),
    });

/** Основная сделка презентации (читается по ID). */
const baseDeal = (id: number, complect: string, sum: number): FakeRow => ({
    ID: String(id),
    TITLE: `Основная ${id}`,
    OPPORTUNITY: String(sum),
    [COMPLECT]: complect,
    DATE_MODIFY: '2026-10-13T15:00:00+03:00',
});

/** Выигранная в день сделка «ОП Основная». */
const sale = (id: number, sum: number): FakeRow => ({
    ID: String(id),
    TITLE: `Продажа ${id}`,
    CATEGORY_ID: '0',
    ASSIGNED_BY_ID: '2077',
    CLOSEDATE: '2026-10-14T00:00:00+03:00',
    DATE_MODIFY: '2026-10-14T12:00:00+03:00',
    OPPORTUNITY: String(sum),
    COMPANY_ID: '38947',
});

const rowsOf = (ids: readonly number[]) =>
    Object.fromEntries(
        ids.map(id => [String(id), [{ productName: `Товар ${id}` }]]),
    );

/** Все сочетания своего комплекта и суммы с основной сделкой. */
function grid(): FakeDealsData {
    return {
        lists: {
            plan: [
                // Свой комплект и сумма — свои строки.
                pres(1001, { complect: 'Свой', sum: 50_000, base: 9101 }),
                // Своя сумма без комплекта, у основной комплект — её строки.
                pres(1002, { sum: 30_000, base: 9102 }),
                // Своя сумма без комплекта, у основной его нет — свои строки.
                pres(1003, { sum: 30_000, base: 9103 }),
                // Свой комплект, сумма 0, у основной сумма — свои строки.
                pres(1004, { complect: 'Свой 4', base: 9104 }),
                // Свой комплект, сумма 0, у основной суммы нет — без строк.
                pres(1005, { complect: 'Свой 5', base: 9105 }),
                // Без комплекта и суммы, у основной сумма — её строки.
                pres(1006, { base: 9106 }),
                // Ни у кого ни комплекта, ни суммы — без строк.
                pres(1007, { base: 9107 }),
                // Основная не нашлась — без строк.
                pres(1008, { base: 9999 }),
                // Без основной сделки.
                pres(1009, {}),
                pres(1010, { complect: 'Свой 10' }),
                // Основная — продажа дня без суммы: строк нет ни у кого.
                pres(1011, { base: 8001 }),
                // Основная — продажа дня с суммой: её строки у обоих.
                pres(1012, { base: 8002 }),
            ],
            sales: [sale(8001, 0), sale(8002, 50_000)],
        },
        deals: [
            baseDeal(9101, 'Базовый 1', 100_000),
            baseDeal(9102, 'Базовый 2', 70_000),
            baseDeal(9103, '', 70_000),
            baseDeal(9104, 'Базовый 4', 80_000),
            baseDeal(9105, '', 0),
            baseDeal(9106, '', 90_000),
            baseDeal(9107, '', 0),
        ],
        companies: [{ ID: '38947', TITLE: 'ООО Ромашка' }],
        productRows: rowsOf([
            ...range(1001, 12),
            ...range(9101, 7),
            8001,
            8002,
        ]),
    };
}

/** Презентации со своим комплектом и суммой (свои строки) без основной. */
function ownComplects(count: number): FakeDealsData {
    const ids = range(20_000, count);
    return {
        lists: {
            plan: ids.map(id =>
                pres(id, { complect: `Комплект ${id}`, sum: 1000 }),
            ),
        },
        companies: [{ ID: '38947', TITLE: 'ООО Ромашка' }],
        productRows: rowsOf(ids),
    };
}

const productNamesById = (partition: DigestPresentationsPartition) =>
    new Map(partition.items.map(item => [item.dealId, item.productNames]));

describe('Презентации дня: одна пачка после списков, числа те же', () => {
    it('своя сделка с комплектом и без, сумма 0, основная с комплектом и без — как у эталона', async () => {
        const { legacy, next } = await bothPaths(grid());

        expect(comparable(next)).toEqual(comparable(legacy));
        const names = productNamesById(next);
        expect(names.get(1001)).toEqual(['Товар 1001']);
        expect(names.get(1002)).toEqual(['Товар 9102']);
        expect(names.get(1003)).toEqual(['Товар 1003']);
        expect(names.get(1004)).toEqual(['Товар 1004']);
        expect(names.get(1005)).toEqual([]);
        expect(names.get(1006)).toEqual(['Товар 9106']);
        expect(names.get(1007)).toEqual([]);
        expect(names.get(1012)).toEqual(['Товар 8002']);
        // Продажа без суммы — без строк, хоть её строки и читались как
        // возможной основной сделки.
        const sales = new Map(next.sales.map(row => [row.dealId, row]));
        expect(sales.get(8001)?.productNames).toEqual([]);
        expect(sales.get(8002)?.productNames).toEqual(['Товар 8002']);
        // Сумма и комплект с основной — как раньше.
        const items = new Map(next.items.map(item => [item.dealId, item]));
        expect(items.get(1004)?.sum).toBe(80_000);
        expect(items.get(1002)?.complectSource).toBe('base');
        expect(items.get(1002)?.complectName).toBe('Базовый 2');
    });

    it('после списков — одна пачка: презентации продаж, основные сделки, названия, строки сделок из списков; строки основных не из списков — после неё, только у владельцев', async () => {
        const { bitrix } = await bothPaths(grid());

        expect(bitrix.batches).toHaveLength(3);
        const [, details, late] = bitrix.batches;
        expect(details.filter(key => key.startsWith('salepres'))).toEqual([
            'salepres0_0',
        ]);
        expect(details).toEqual(expect.arrayContaining(['base_0', 'co_0']));
        const rows = details.filter(key => key.startsWith('rows_'));
        // Возможные владельцы из списков дня: свои (1001–1005; 1010 —
        // комплект без суммы и без основной не нужен), продажи — и как
        // основная (8001), и с суммой (8002); 1002 — и своя, и основная
        // (решается после пачки).
        expect(rows.sort()).toEqual(
            [1001, 1002, 1003, 1004, 1005, 8001, 8002]
                .map(id => `rows_${id}`)
                .sort(),
        );
        // Основные не из списков — только настоящие владельцы: 9102
        // (комплект), 9106 (сумма); 9103 и 9107 — нет, 9999 не нашлась.
        expect([...late].sort()).toEqual(['rows_9102', 'rows_9106']);
    });

    it('основная удалена или слита — её строк не просим (Битрикс ответил бы ACCESS_DENIED и уронил бы пачку), числа как у эталона', async () => {
        const data = grid();
        const { legacy, next, bitrix } = await bothPaths(data);

        expect(comparable(next)).toEqual(comparable(legacy));
        expect(bitrix.commands.map(([key]) => key)).not.toContain('rows_9999');
        const deleted = next.items.find(item => item.dealId === 1008);
        expect(deleted?.baseDeal?.id).toBe(9999);
        expect(deleted?.productNames).toEqual([]);
        // Подделка отвечает как Битрикс: строки несуществующей сделки —
        // ошибка команды, ключа в ответе нет (strict-пачка бы упала).
        const probe = new FakeDealsBitrix(data);
        probe.api.addCmdBatch('rows_9999', 'crm.item.productrow.list', {
            filter: { '=ownerType': 'D', '=ownerId': 9999 },
            start: -1,
        });
        const [chunk] =
            (await probe.api.callBatchWithConcurrency()) as unknown as {
                result: Record<string, unknown>;
                result_error: Record<string, unknown>;
            }[];
        expect(chunk.result).toEqual({});
        expect(chunk.result_error).toEqual({
            rows_9999: PRODUCT_ROWS_NO_OWNER_ERROR,
        });
    });

    it('ровно 200 возможных владельцев — строки в той же пачке, числа те же', async () => {
        const { legacy, next, bitrix } = await bothPaths(ownComplects(200));

        expect(comparable(next)).toEqual(comparable(legacy));
        const last = bitrix.batches[bitrix.batches.length - 1];
        expect(last).toContain('co_0');
        expect(last.filter(key => key.startsWith('rows_'))).toHaveLength(200);
        expect(next.items.every(item => item.productNames.length === 1)).toBe(
            true,
        );
    });

    it('больше 200 возможных владельцев — строки отдельной пачкой после неё, по первым 200, как раньше', async () => {
        const { legacy, next, bitrix } = await bothPaths(ownComplects(250));

        expect(comparable(next)).toEqual(comparable(legacy));
        const [details, rows] = bitrix.batches.slice(-2);
        expect(details.some(key => key.startsWith('rows_'))).toBe(false);
        expect(rows).toHaveLength(200);
        expect(rows.every(key => key.startsWith('rows_'))).toBe(true);
        expect(
            next.items.filter(item => item.productNames.length === 0),
        ).toHaveLength(50);
    });

    it('возможных владельцев больше 200, настоящих меньше — числа те же', async () => {
        const ids = range(30_000, 150);
        const data: FakeDealsData = {
            lists: {
                // Своя сумма без комплекта: возможны и свои строки, и основной.
                plan: ids.map(id => pres(id, { sum: 500, base: id + 100_000 })),
            },
            deals: ids.map(id => baseDeal(id + 100_000, `Комплект ${id}`, 0)),
            companies: [{ ID: '38947', TITLE: 'ООО Ромашка' }],
            productRows: rowsOf([...ids, ...ids.map(id => id + 100_000)]),
        };

        const { legacy, next, bitrix } = await bothPaths(data);

        expect(comparable(next)).toEqual(comparable(legacy));
        const rows = bitrix.batches[bitrix.batches.length - 1];
        expect(rows).toHaveLength(150);
        expect(rows.every(key => Number(key.slice(5)) > 100_000)).toBe(true);
    });
});

describe('Презентации дня: сколько обращений после списков', () => {
    it('основные сделки — только продажи дня: одна пачка после списков (2 обращения)', async () => {
        const data: FakeDealsData = {
            lists: {
                plan: [
                    pres(1101, { base: 8002 }),
                    pres(1102, { complect: 'Свой', sum: 1000 }),
                ],
                sales: [sale(8002, 50_000)],
            },
            companies: [{ ID: '38947', TITLE: 'ООО Ромашка' }],
            productRows: rowsOf([1102, 8002]),
        };

        const { legacy, next, bitrix } = await bothPaths(data);

        expect(comparable(next)).toEqual(comparable(legacy));
        expect(bitrix.requests()).toBe(2);
        expect(productNamesById(next).get(1101)).toEqual(['Товар 8002']);
    });

    it('основных-владельцев не из списков нет (не нашлась; без комплекта и суммы) — 2 обращения, числа как у эталона', async () => {
        const data: FakeDealsData = {
            lists: {
                plan: [pres(1201, { base: 9999 }), pres(1202, { base: 9107 })],
            },
            deals: [baseDeal(9107, '', 0)],
            companies: [{ ID: '38947', TITLE: 'ООО Ромашка' }],
            productRows: rowsOf([1201, 1202, 9107]),
        };

        const { legacy, next, bitrix } = await bothPaths(data);

        expect(comparable(next)).toEqual(comparable(legacy));
        expect(bitrix.requests()).toBe(2);
        expect(
            bitrix.commands.some(
                ([, method]) => method === 'crm.item.productrow.list',
            ),
        ).toBe(false);
    });

    it('основная не из списков стала владельцем — её строки третьим обращением (сегодня, «Пересчитать»)', async () => {
        const { bitrix } = await bothPaths(grid());

        expect(bitrix.requests()).toBe(3);
    });

    it('закрытый день с кэшем справочников: холодный — 3 обращения (строки основных после пачки), тёплый — 2, числа как у эталона', async () => {
        const data = grid();
        const refs = { domain: 'a.bitrix24.ru', store: memoryRefsStore() };
        const closed = (bitrix: FakeDealsBitrix) =>
            new DigestPresentationsLoader(bitrix.api as never, fields, {
                refs: refs as never,
                closedDay: true,
            }).load(DAY);
        const coldBitrix = new FakeDealsBitrix(data);
        const cold = await closed(coldBitrix);
        const warmBitrix = new FakeDealsBitrix(data);
        const warm = await closed(warmBitrix);

        const legacy = await legacyOf(data);
        expect(comparable(cold)).toEqual(comparable(legacy));
        expect(comparable(warm)).toEqual(comparable(legacy));
        expect(coldBitrix.requests()).toBe(3);
        expect(coldBitrix.batches[2]?.sort()).toEqual([
            'rows_9102',
            'rows_9106',
        ]);
        expect(warmBitrix.requests()).toBe(2);
        expect(
            warmBitrix.commands.some(
                ([, method]) => method === 'crm.item.productrow.list',
            ),
        ).toBe(false);
    });
});
