import { IncompleteBatchError } from '../../shared/lib/batch-completeness.util';
import {
    DigestCursorPageDroppedError,
    loadCursorLists,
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

    it('потолок: дошли при полной странице — обрезано, лишних раундов нет', async () => {
        const bitrix = new FakeDealsBitrix({
            lists: { plan: range(1, 130).map(id => presDeal(id)) },
        });

        const lists = await loadCursorLists(
            bitrix.api as never,
            [query('a', PLAN, 100)],
            'тест',
        );

        expect(lists.get('a')?.rows).toHaveLength(100);
        expect(lists.get('a')?.truncated).toBe(true);
        expect(bitrix.batches).toHaveLength(2);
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
