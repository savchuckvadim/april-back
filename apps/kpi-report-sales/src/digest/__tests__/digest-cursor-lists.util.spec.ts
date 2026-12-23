import { IncompleteBatchError } from '../../shared/lib/batch-completeness.util';
import {
    DigestCursorPageDroppedError,
    loadCursorLists,
    loadCursorListsWith,
} from '../lib/digest-cursor-lists.util';
import { FakeDealsBitrix, presDeal } from './digest-fake-deals.fixture';

/**
 * Списки CRM без подсчёта total: раунды одной пачкой, курсор `>ID`,
 * следующая страница — только у полной, потолок и признак обрезки, громкие
 * ошибки на пропавшую команду и ответ без массива.
 */

const range = (from: number, count: number): number[] =>
    Array.from({ length: count }, (_, index) => from + index);

const query = (key: string, filter: Record<string, unknown>, cap = 2000) => ({
    key,
    method: 'crm.deal.list',
    filter,
    select: ['ID'],
    cap,
});

const PLAN = { '>=UF_CRM_NEXT_PRES_PLAN_DATE': 'x' };
const DONE = { '>=UF_CRM_LAST_PRES_DONE_DATE': 'x' };

describe('loadCursorLists', () => {
    it('первые страницы всех списков — одной пачкой; дальше — только полные, курсором >ID', async () => {
        const bitrix = new FakeDealsBitrix({
            lists: {
                plan: range(100, 120).map(id => presDeal(id)),
                done: range(500, 7).map(id => presDeal(id)),
            },
        });

        const lists = await loadCursorLists(
            bitrix.api as never,
            [query('a', PLAN), query('b', DONE)],
            'тест',
        );

        expect(bitrix.batches).toEqual([['a_0', 'b_0'], ['a_1'], ['a_2']]);
        expect(lists.get('a')?.rows.map(row => Number(row.ID))).toEqual(
            range(100, 120),
        );
        expect(lists.get('b')?.rows).toHaveLength(7);
        expect(lists.get('a')?.truncated).toBe(false);
        const [, , params] = bitrix.commands[2];
        expect(params).toMatchObject({
            filter: { ...PLAN, '>ID': 149 },
            order: { ID: 'ASC' },
            start: -1,
        });
    });

    it.each([
        [
            'ровно потолок — проверка следующей страницы пуста: не обрезано',
            100,
            100,
            false,
            3,
        ],
        [
            'потолок набран на полной странице, дальше есть строки — обрезано',
            130,
            100,
            true,
            3,
        ],
        [
            'потолок не кратен странице — часть страницы потеряна: обрезано',
            140,
            120,
            true,
            3,
        ],
        ['строк меньше потолка — не обрезано', 90, 100, false, 2],
    ])('%s', async (_title, total, cap, truncated, batches) => {
        const bitrix = new FakeDealsBitrix({
            lists: { plan: range(1, total).map(id => presDeal(id)) },
        });

        const lists = await loadCursorLists(
            bitrix.api as never,
            [query('a', PLAN, cap)],
            'тест',
        );

        expect(lists.get('a')?.rows).toHaveLength(Math.min(total, cap));
        expect(lists.get('a')?.truncated).toBe(truncated);
        // Проверка за потолком — командой следующего раунда, не вызовом.
        expect(bitrix.batches).toHaveLength(batches);
        expect(bitrix.calls).toEqual([]);
    });

    it('пропавшая команда пачки — громкая ошибка', async () => {
        const bitrix = new FakeDealsBitrix({ lists: {} });
        bitrix.api.callBatchWithConcurrency.mockResolvedValueOnce([
            { result: {}, result_total: {}, result_error: {}, result_next: {} },
        ] as never);

        await expect(
            loadCursorLists(bitrix.api as never, [query('a', PLAN)], 'тест'),
        ).rejects.toBeInstanceOf(IncompleteBatchError);
    });

    it('ответ команды без массива строк — громкая ошибка', async () => {
        const bitrix = new FakeDealsBitrix({ lists: {} });
        bitrix.api.callBatchWithConcurrency.mockResolvedValueOnce([
            {
                result: { a_0: { error: 'x' } },
                result_total: {},
                result_error: {},
                result_next: {},
            },
        ] as never);

        await expect(
            loadCursorLists(bitrix.api as never, [query('a', PLAN)], 'тест'),
        ).rejects.toBeInstanceOf(DigestCursorPageDroppedError);
    });

    it('нет списков — ни одного обращения', async () => {
        const bitrix = new FakeDealsBitrix({ lists: {} });

        const lists = await loadCursorLists(bitrix.api as never, [], 'тест');

        expect(lists.size).toBe(0);
        expect(bitrix.requests()).toBe(0);
    });
});

describe('loadCursorListsWith: первый раунд — вместе с прочими командами', () => {
    const rowsCommand = (dealId: number) => ({
        key: `rows_${dealId}`,
        method: 'crm.item.productrow.list',
        params: { filter: { '=ownerType': 'D', '=ownerId': dealId } },
    });

    it('прочие команды — в первой пачке со списками, дальше — только курсоры полных; их ответы — по ключам', async () => {
        const bitrix = new FakeDealsBitrix({
            lists: { plan: range(100, 60).map(id => presDeal(id)) },
            // Сделка 8 — без товаров (есть, но строк нет).
            productRows: { '7': [{ productName: 'Юрист' }], '8': [] },
        });

        const { lists, extra } = await loadCursorListsWith(
            bitrix.api as never,
            [query('a', PLAN)],
            [rowsCommand(7), rowsCommand(8)],
            'тест',
        );

        expect(bitrix.batches).toEqual([['a_0', 'rows_7', 'rows_8'], ['a_1']]);
        expect(lists.get('a')?.rows).toHaveLength(60);
        expect(Object.keys(extra)).toEqual(['rows_7', 'rows_8']);
        expect(extra.rows_7).toEqual({
            productRows: [{ productName: 'Юрист' }],
        });
    });

    it('списков нет — одна пачка из прочих команд; нет ничего — без обращений', async () => {
        const bitrix = new FakeDealsBitrix({
            lists: {},
            productRows: { '7': [] },
        });

        const only = await loadCursorListsWith(
            bitrix.api as never,
            [],
            [rowsCommand(7)],
            'тест',
        );
        expect(bitrix.batches).toEqual([['rows_7']]);
        expect(only.lists.size).toBe(0);

        const none = await loadCursorListsWith(
            bitrix.api as never,
            [],
            [],
            'тест',
        );
        expect(none.extra).toEqual({});
        expect(bitrix.requests()).toBe(1);
    });

    it('пропавшая прочая команда — громкая ошибка, как у списков', async () => {
        const bitrix = new FakeDealsBitrix({ lists: {} });
        bitrix.api.callBatchWithConcurrency.mockResolvedValueOnce([
            {
                result: { a_0: [] },
                result_total: {},
                result_error: {},
                result_next: {},
            },
        ] as never);

        await expect(
            loadCursorListsWith(
                bitrix.api as never,
                [query('a', PLAN)],
                [rowsCommand(7)],
                'тест',
            ),
        ).rejects.toBeInstanceOf(IncompleteBatchError);
    });
});
