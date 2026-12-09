/**
 * Выгрузка элементов списка (`lists.element.get`) по НЕСКОЛЬКИМ фильтрам
 * двумя strict-батчами: первые страницы всех запросов — один батч, страницы
 * с `start=N*50` тех запросов, где строк больше страницы, — второй. Для
 * отчёта по отделу это один-два HTTP-похода вместо похода на сотрудника
 * (брат постраничного `loadListElements` дайджеста, который читает ОДИН
 * фильтр: первая страница — отдельным вызовом, остальные — батчем).
 *
 * Порядок по ID: новые строки появляются в конце, offset-страницы не плывут,
 * пока идёт выгрузка. Громкие ошибки: пропавшая команда — исключение
 * (`assertBatchComplete`), страница без массива — тоже; тихо неполной
 * выборки не бывает (инцидент 2026-07-27/28). Объём — `cap`: больше —
 * `truncated`, решает вызывающий (отчёт пишет предупреждение, не падает).
 */
import type { BitrixBaseApi } from '@lib/bitrix';
import {
    assertBatchComplete,
    mergeBatchResults,
    type MergedBatchResults,
} from './batch-completeness.util';

/** Страница `lists.element.get` — Битрикс отдаёт по 50 элементов. */
export const BITRIX_LIST_PAGE_SIZE = 50;

/** Тип инфоблока универсальных списков (как в kpi-report и дайджесте). */
const LISTS_IBLOCK_TYPE_ID = 'lists';
export const LISTS_ELEMENT_GET_METHOD = 'lists.element.get';

export type ListElementRow = Record<string, unknown>;

export type ListElementsBatchApi = Pick<
    BitrixBaseApi,
    'addCmdBatch' | 'callBatchWithConcurrency'
>;

/** Страница пришла без массива `result` — дроп rate-limiter или обрыв. */
export class ListPageDroppedError extends Error {
    constructor(key: string, pageStart: number, context: string) {
        super(
            `${LISTS_ELEMENT_GET_METHOD}: страница start=${pageStart} запроса ` +
                `${key} (${context}) потеряна — ответ без массива result. ` +
                'Данные были бы неполными, расчёт остановлен.',
        );
        this.name = 'ListPageDroppedError';
    }
}

export interface ListElementsBatchQuery {
    /** Ключ запроса — им же помечены команды батча и результат. */
    key: string;
    listId: string;
    filter: Record<string, unknown>;
    select: string[];
}

export interface ListElementsBatchOptions {
    /** Предохранитель объёма ОДНОГО запроса: больше — truncated. */
    cap: number;
    /** Контекст для сообщений об ошибках. */
    context: string;
}

export interface ListElementsBatchResult {
    rows: ListElementRow[];
    /** Сколько строк подходит под фильтр по данным Битрикса. */
    total: number;
    truncated: boolean;
}

const pageKey = (key: string, start: number): string => `${key}__${start}`;

function pageParams(
    query: ListElementsBatchQuery,
    start: number,
): Record<string, unknown> {
    return {
        IBLOCK_TYPE_ID: LISTS_IBLOCK_TYPE_ID,
        IBLOCK_ID: query.listId,
        filter: query.filter,
        select: query.select,
        ELEMENT_ORDER: { ID: 'ASC' },
        start,
    };
}

/** Строки команды батча; не массив — громкая ошибка дропа. */
function pageRows(
    merged: MergedBatchResults,
    cmdKey: string,
    queryKey: string,
    start: number,
    context: string,
): ListElementRow[] {
    const page = merged.result[cmdKey];
    if (!Array.isArray(page)) {
        throw new ListPageDroppedError(queryKey, start, context);
    }
    return page as ListElementRow[];
}

async function runStrictBatch(
    api: ListElementsBatchApi,
    keys: readonly string[],
    context: string,
): Promise<MergedBatchResults> {
    const merged = mergeBatchResults(
        await api.callBatchWithConcurrency(1, { strict: true }),
    );
    assertBatchComplete(merged, keys, context);
    return merged;
}

/** Смещения страниц после первой до предела `min(total, cap)`. */
function pageStarts(total: number, cap: number): number[] {
    const limit = Math.min(total, cap);
    const starts: number[] = [];
    for (
        let start = BITRIX_LIST_PAGE_SIZE;
        start < limit;
        start += BITRIX_LIST_PAGE_SIZE
    ) {
        starts.push(start);
    }
    return starts;
}

/**
 * Элементы списка по каждому запросу: ключ запроса → строки, total и
 * признак усечения. Пустой список запросов — пустая карта без походов в
 * Битрикс. Команды копятся и отправляются на ТОМ ЖЕ инстансе api — звать
 * только когда прежний батч инстанса уже отправлен.
 */
export async function loadListElementsBatch(
    api: ListElementsBatchApi,
    queries: readonly ListElementsBatchQuery[],
    options: ListElementsBatchOptions,
): Promise<Map<string, ListElementsBatchResult>> {
    const results = new Map<string, ListElementsBatchResult>();
    if (!queries.length) return results;

    for (const query of queries) {
        api.addCmdBatch(
            query.key,
            LISTS_ELEMENT_GET_METHOD,
            pageParams(query, 0),
        );
    }
    const first = await runStrictBatch(
        api,
        queries.map(query => query.key),
        options.context,
    );

    const tail: { query: ListElementsBatchQuery; start: number }[] = [];
    for (const query of queries) {
        const rows = [
            ...pageRows(first, query.key, query.key, 0, options.context),
        ];
        const reportedTotal = Number(first.totals[query.key]);
        const total =
            Number.isFinite(reportedTotal) && reportedTotal >= rows.length
                ? reportedTotal
                : rows.length;
        results.set(query.key, {
            rows,
            total,
            truncated: total > options.cap,
        });
        for (const start of pageStarts(total, options.cap)) {
            tail.push({ query, start });
        }
    }
    if (!tail.length) return results;

    for (const { query, start } of tail) {
        api.addCmdBatch(
            pageKey(query.key, start),
            LISTS_ELEMENT_GET_METHOD,
            pageParams(query, start),
        );
    }
    const rest = await runStrictBatch(
        api,
        tail.map(({ query, start }) => pageKey(query.key, start)),
        options.context,
    );
    for (const { query, start } of tail) {
        const result = results.get(query.key);
        if (!result) continue;
        result.rows.push(
            ...pageRows(
                rest,
                pageKey(query.key, start),
                query.key,
                start,
                options.context,
            ),
        );
    }
    for (const result of results.values()) {
        result.rows = result.rows.slice(0, options.cap);
    }
    return results;
}
