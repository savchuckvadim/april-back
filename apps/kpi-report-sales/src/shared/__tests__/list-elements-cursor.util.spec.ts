import { LISTS_ELEMENT_GET_METHOD } from '../constants/lists.const';
import { IncompleteBatchError } from '../lib/batch-completeness.util';
import {
    ListPageDroppedError,
    type ListElementRow,
} from '../lib/list-elements-batch.util';
import { loadListElementsByCursor } from '../lib/list-elements-cursor.util';
import {
    createFakeListBitrix,
    listRows,
    type FakeListAnswer,
} from './fixtures/fake-list-bitrix.fixture';

/**
 * Список без подсчёта total: раунды одним батчем, курсор `>ID`, следующая
 * страница — только у полной, предохранитель и громкие ошибки.
 */
const query = (key: string) => ({
    key,
    listId: '55',
    filter: { PROPERTY_102: key },
    select: ['ID'],
});
const options = { cap: 20_000, context: 'тест' };

/** Ключ команды → ключ запроса (`a`, `a__after_50` → `a`). */
const bitrixOf = (answers: Record<string, FakeListAnswer>) =>
    createFakeListBitrix(({ key }) => answers[key.split('__')[0]] ?? {});

const load = (
    api: ReturnType<typeof bitrixOf>['api'],
    keys: string[],
    overrides: Partial<typeof options> = {},
) =>
    loadListElementsByCursor(api, keys.map(query), {
        ...options,
        ...overrides,
    });

describe('loadListElementsByCursor', () => {
    it('нет запросов — нет походов в Битрикс', async () => {
        const { api } = bitrixOf({});

        expect((await load(api, [])).size).toBe(0);
        expect(api.callBatchWithConcurrency).not.toHaveBeenCalled();
    });

    it('первые страницы — одним strict-батчем без total; дальше — только полные, с >ID последней строки', async () => {
        const { api, batches } = bitrixOf({
            a: { rows: listRows(1, 120) },
            b: { rows: listRows(900, 3) },
        });

        const result = await load(api, ['a', 'b']);

        expect(batches.map(batch => batch.map(({ key }) => key))).toEqual([
            ['a', 'b'],
            ['a__after_50'],
            ['a__after_100'],
        ]);
        expect(api.callBatchWithConcurrency).toHaveBeenCalledWith(1, {
            strict: true,
        });
        expect(api.addCmdBatch).toHaveBeenNthCalledWith(
            1,
            'a',
            LISTS_ELEMENT_GET_METHOD,
            {
                IBLOCK_TYPE_ID: 'lists',
                IBLOCK_ID: '55',
                filter: { PROPERTY_102: 'a' },
                select: ['ID'],
                ELEMENT_ORDER: { ID: 'ASC' },
                start: -1,
            },
        );
        expect(batches[1][0].params).toMatchObject({
            filter: { PROPERTY_102: 'a', '>ID': 50 },
            start: -1,
        });
        expect(result.get('a')).toEqual({
            rows: listRows(1, 120),
            truncated: false,
        });
        expect(result.get('b')?.rows).toHaveLength(3);
    });

    it('5 536 записей (Воронеж) — прочитаны все, по одному батчу за раз', async () => {
        const { api, batches } = bitrixOf({ a: { rows: listRows(1, 5_536) } });
        let running = 0;
        const answer = api.callBatchWithConcurrency.getMockImplementation();
        api.callBatchWithConcurrency.mockImplementation(async () => {
            running += 1;
            expect(running).toBe(1);
            const chunks = await answer!();
            running -= 1;
            return chunks;
        });

        const result = await load(api, ['a']);

        expect(result.get('a')?.rows).toHaveLength(5_536);
        expect(result.get('a')?.truncated).toBe(false);
        expect(batches).toHaveLength(Math.ceil(5_536 / 50));
    });

    it.each([
        ['ровно предохранитель — не обрезано', 100, 100, false],
        ['строк больше на одну — обрезано', 101, 100, true],
        ['предохранитель не кратен странице — обрезано', 140, 120, true],
        ['строк меньше — не обрезано', 90, 100, false],
    ])('%s', async (_title, total, cap, truncated) => {
        const { api } = bitrixOf({ a: { rows: listRows(1, total) } });

        const result = await load(api, ['a'], { cap });

        expect(result.get('a')?.rows).toHaveLength(Math.min(total, cap));
        expect(result.get('a')?.truncated).toBe(truncated);
    });

    it('пропавшая команда и ответ без массива — громкие ошибки', async () => {
        await expect(
            load(bitrixOf({ a: { drop: true } }).api, ['a']),
        ).rejects.toBeInstanceOf(IncompleteBatchError);
        await expect(
            load(bitrixOf({ a: { rows: null } }).api, ['a']),
        ).rejects.toBeInstanceOf(ListPageDroppedError);
    });

    it('полная страница без ID — курсор не сдвинулся: ошибка, а не вечный цикл и не тихий обрыв', async () => {
        const rows: ListElementRow[] = Array.from({ length: 50 }, () => ({}));
        const { api } = bitrixOf({ a: {} });
        api.callBatchWithConcurrency.mockResolvedValueOnce([
            {
                result: { a: rows },
                result_total: [],
                result_error: [],
                result_next: [],
            },
        ] as never);

        await expect(load(api, ['a'])).rejects.toThrow('курсор не сдвинулся');
    });
});
