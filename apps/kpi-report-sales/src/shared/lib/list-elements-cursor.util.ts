/**
 * Выгрузка элементов списка (`lists.element.get`) по НЕСКОЛЬКИМ фильтрам
 * курсором `>ID` без подсчёта total (`start: -1`) — брат
 * `loadListElementsBatch` для выборок, где total не нужен, а строк могут
 * быть тысячи (правило владельца 18.12).
 *
 * Раунды по очереди: за раунд — по одной странице каждому запросу, у
 * которого прошлая страница полная, все — ОДНИМ strict-батчем (команды
 * батча Битрикс выполняет одну за другой); параллельных обращений нет.
 * Страницы — по возрастанию ID, следующая — с `>ID` последней строки, до
 * неполной страницы. Громкие ошибки, как у брата: пропавшая команда, ответ
 * без массива и курсор, который не сдвинулся, — исключение, а не тихо
 * неполная выборка. Объём — `cap` на запрос: строк больше — `truncated`
 * (ровно `cap` — нет: за полной страницей читается ещё одна).
 */
import { LISTS_ELEMENT_GET_METHOD } from '../constants/lists.const';
import { firstScalar } from './list-element-value.util';
import {
    BITRIX_LIST_PAGE_SIZE,
    ListPageDroppedError,
    pageParams,
    pageRows,
    runStrictBatch,
    type ListElementRow,
    type ListElementsBatchApi,
    type ListElementsBatchOptions,
    type ListElementsBatchQuery,
} from './list-elements-batch.util';

const CURSOR_FILTER_KEY = '>ID';
const NO_TOTAL_START = -1;

export interface ListElementsCursorResult {
    rows: ListElementRow[];
    /** Строк больше предохранителя: отданы первые `cap`. */
    truncated: boolean;
}

/** Запрос и последний прочитанный ID (0 — первая страница, без курсора). */
interface ListCursor {
    query: ListElementsBatchQuery;
    lastId: number;
}

const cursorKey = ({ query, lastId }: ListCursor): string =>
    lastId ? `${query.key}__after_${lastId}` : query.key;

const cursorPage = ({ lastId }: ListCursor): string => `после ID ${lastId}`;

const cursorParams = ({ query, lastId }: ListCursor): Record<string, unknown> =>
    pageParams(
        lastId
            ? {
                  ...query,
                  filter: { ...query.filter, [CURSOR_FILTER_KEY]: lastId },
              }
            : query,
        NO_TOTAL_START,
    );

/** Курсор за полной страницей; не сдвинулся — громкая ошибка. */
function advance(
    cursor: ListCursor,
    page: readonly ListElementRow[],
    context: string,
): ListCursor {
    const lastId = page.reduce(
        (max, row) => Math.max(max, Number(firstScalar(row.ID)) || 0),
        cursor.lastId,
    );
    if (lastId <= cursor.lastId) {
        throw new ListPageDroppedError(
            cursor.query.key,
            cursorPage(cursor),
            context,
            'курсор не сдвинулся',
        );
    }
    return { query: cursor.query, lastId };
}

/**
 * Элементы списка по каждому запросу: ключ запроса → строки и признак
 * усечения. Пустой список запросов — пустая карта без походов в Битрикс.
 * Команды копятся и отправляются на ТОМ ЖЕ инстансе api — звать только
 * когда прежний батч инстанса уже отправлен.
 */
export async function loadListElementsByCursor(
    api: ListElementsBatchApi,
    queries: readonly ListElementsBatchQuery[],
    { cap, context }: ListElementsBatchOptions,
): Promise<Map<string, ListElementsCursorResult>> {
    const results = new Map<string, ListElementsCursorResult>();
    let pending: ListCursor[] = queries.map(query => ({ query, lastId: 0 }));
    while (pending.length) {
        for (const cursor of pending) {
            api.addCmdBatch(
                cursorKey(cursor),
                LISTS_ELEMENT_GET_METHOD,
                cursorParams(cursor),
            );
        }
        const merged = await runStrictBatch(
            api,
            pending.map(cursorKey),
            context,
        );
        const next: ListCursor[] = [];
        for (const cursor of pending) {
            const { key } = cursor.query;
            const page = pageRows(
                merged,
                cursorKey(cursor),
                key,
                cursorPage(cursor),
                context,
            );
            const rows = results.get(key)?.rows ?? [];
            rows.push(...page);
            const truncated = rows.length > cap;
            results.set(key, {
                rows: truncated ? rows.slice(0, cap) : rows,
                truncated,
            });
            if (truncated || page.length < BITRIX_LIST_PAGE_SIZE) continue;
            next.push(advance(cursor, page, context));
        }
        pending = next;
    }
    return results;
}
