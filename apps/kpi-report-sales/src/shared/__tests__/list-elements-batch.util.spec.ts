import { LISTS_ELEMENT_GET_METHOD } from '../constants/lists.const';
import { IncompleteBatchError } from '../lib/batch-completeness.util';
import {
    ListPageDroppedError,
    loadListElementsBatch,
    type ListElementRow,
} from '../lib/list-elements-batch.util';

const row = (id: number): ListElementRow => ({
    ID: String(id),
    NAME: `e${id}`,
});
const page = (from: number, count: number): ListElementRow[] =>
    Array.from({ length: count }, (_, index) => row(from + index));

/** Ответ Битрикса на команду: строки и total (по умолчанию — число строк). */
interface PageAnswer {
    rows: ListElementRow[] | null;
    total?: number;
}

/**
 * Инстанс api: копит команды, на батч отвечает по карте ответов (ключ
 * команды → страница). Команда без ответа в карте пропадает из результата —
 * так проверяется контроль полноты; `rows: null` — ответ без массива.
 */
function createApi(answers: Record<string, PageAnswer>) {
    let pending: string[] = [];
    const api = {
        addCmdBatch: jest.fn<void, [string, string, Record<string, unknown>]>(
            key => {
                pending.push(key);
            },
        ),
        callBatchWithConcurrency: jest.fn(() => {
            const keys = pending;
            pending = [];
            const result: Record<string, unknown> = {};
            const totals: Record<string, number> = {};
            for (const key of keys) {
                const answer = answers[key];
                if (!answer) continue;
                result[key] = answer.rows === null ? { time: {} } : answer.rows;
                totals[key] = answer.total ?? answer.rows?.length ?? 0;
            }
            return Promise.resolve([
                {
                    result,
                    result_total: totals,
                    result_error: [],
                    result_next: [],
                },
            ]);
        }),
    };
    return api;
}

const query = (key: string) => ({
    key,
    listId: '55',
    filter: { PROPERTY_102: key },
    select: ['ID', 'NAME'],
});
const options = { cap: 20_000, context: 'тест' };

describe('loadListElementsBatch', () => {
    it('нет запросов — нет походов в Битрикс', async () => {
        const api = createApi({});

        const result = await loadListElementsBatch(api as never, [], options);

        expect(result.size).toBe(0);
        expect(api.callBatchWithConcurrency).not.toHaveBeenCalled();
    });

    it('по странице на запрос — один strict-батч, параметры lists.element.get со start 0', async () => {
        const api = createApi({
            a: { rows: page(1, 20) },
            b: { rows: page(100, 3) },
        });

        const result = await loadListElementsBatch(
            api as never,
            [query('a'), query('b')],
            options,
        );

        expect(api.callBatchWithConcurrency).toHaveBeenCalledTimes(1);
        expect(api.callBatchWithConcurrency).toHaveBeenCalledWith(1, {
            strict: true,
        });
        expect(api.addCmdBatch).toHaveBeenCalledWith(
            'a',
            LISTS_ELEMENT_GET_METHOD,
            {
                IBLOCK_TYPE_ID: 'lists',
                IBLOCK_ID: '55',
                filter: { PROPERTY_102: 'a' },
                select: ['ID', 'NAME'],
                ELEMENT_ORDER: { ID: 'ASC' },
                start: 0,
            },
        );
        expect(result.get('a')).toEqual({
            rows: page(1, 20),
            total: 20,
            truncated: false,
        });
        expect(result.get('b')?.rows).toHaveLength(3);
    });

    it('total 120 у одного запроса — хвостовые страницы 50 и 100 вторым батчем, строки по порядку', async () => {
        const api = createApi({
            a: { rows: page(1, 50), total: 120 },
            a__50: { rows: page(51, 50) },
            a__100: { rows: page(101, 20) },
            b: { rows: page(900, 2) },
        });

        const result = await loadListElementsBatch(
            api as never,
            [query('a'), query('b')],
            options,
        );

        expect(api.callBatchWithConcurrency).toHaveBeenCalledTimes(2);
        const tailCalls = api.addCmdBatch.mock.calls.slice(2);
        expect(tailCalls.map(call => call[0])).toEqual(['a__50', 'a__100']);
        expect(tailCalls[1][2]).toEqual(
            expect.objectContaining({ start: 100 }),
        );
        const a = result.get('a');
        expect(a?.rows).toHaveLength(120);
        expect(a?.rows[0].ID).toBe('1');
        expect(a?.rows[119].ID).toBe('120');
        expect(a?.total).toBe(120);
        expect(a?.truncated).toBe(false);
        expect(result.get('b')?.rows).toHaveLength(2);
    });

    it('пропавшая команда — IncompleteBatchError, а не неполные данные', async () => {
        const api = createApi({ a: { rows: page(1, 5) } });

        await expect(
            loadListElementsBatch(
                api as never,
                [query('a'), query('b')],
                options,
            ),
        ).rejects.toBeInstanceOf(IncompleteBatchError);
    });

    it('пропавшая хвостовая страница — тоже IncompleteBatchError', async () => {
        const api = createApi({ a: { rows: page(1, 50), total: 120 } });

        await expect(
            loadListElementsBatch(api as never, [query('a')], options),
        ).rejects.toBeInstanceOf(IncompleteBatchError);
    });

    it('страница без массива result — громкая ошибка дропа', async () => {
        const api = createApi({ a: { rows: null } });

        await expect(
            loadListElementsBatch(api as never, [query('a')], options),
        ).rejects.toBeInstanceOf(ListPageDroppedError);
    });

    it('cap ограничивает страницы и помечает truncated', async () => {
        const api = createApi({
            a: { rows: page(1, 50), total: 1000 },
            a__50: { rows: page(51, 50) },
        });

        const result = await loadListElementsBatch(api as never, [query('a')], {
            ...options,
            cap: 100,
        });

        expect(api.addCmdBatch).toHaveBeenCalledTimes(2);
        expect(result.get('a')).toEqual(
            expect.objectContaining({ total: 1000, truncated: true }),
        );
        expect(result.get('a')?.rows).toHaveLength(100);
    });
});
