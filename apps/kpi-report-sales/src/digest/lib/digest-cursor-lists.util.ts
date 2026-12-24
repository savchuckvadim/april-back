/**
 * Списки CRM Битрикса без подсчёта total (правило владельца 18.12: везде,
 * где total не нужен, — `start: -1` и курсор `>ID`). Подсчёт total по
 * фильтру с пользовательскими полями — самая дорогая часть `crm.deal.list`
 * (на Воронеже ~5 с на вызов).
 *
 * Раунды: за раунд — по одной команде на каждый список, у которого прошлая
 * страница полная (50), все — ОДНОЙ strict-пачкой того же инстанса (не
 * Promise.all: команды пачки Битрикс выполняет по очереди). Страницы — по
 * возрастанию ID, следующая — с `>ID` последней. Пропавшая команда (дроп
 * rate-limiter) или ответ без массива — исключение, а не тихо неполный
 * список. Потолок `cap` на список: `truncated` — только по факту потери
 * строк: страница не влезла в потолок целиком, либо потолок набран ровно
 * на полной странице и следующая (проверка в следующем раунде той же
 * пачки) не пустая.
 */
import { KPI_DIGEST_LIST_PAGE_SIZE } from '../constants/digest.const';
import { runBatch, type BatchCommand } from './digest-batch.util';
import type { ListElementRow, ListElementsApi } from './digest-page-loader';

/** Курсор: `>ID` последней строки, без подсчёта total. */
const CURSOR_FILTER_KEY = '>ID';
const CURSOR_ORDER = { ID: 'ASC' } as const;
const NO_TOTAL_START = -1;

/** Один список: ключ в пачке, метод CRM, фильтр, поля, потолок строк. */
export interface CursorListQuery {
    /** Уникальный ключ списка (команды пачки — `<ключ>_<раунд>`). */
    key: string;
    method: string;
    filter: Record<string, unknown>;
    select: readonly string[];
    cap: number;
}

export interface CursorListResult {
    rows: ListElementRow[];
    /** Дошли до потолка при полной странице — строк могло быть больше. */
    truncated: boolean;
}

/** Ответ команды курсора без массива строк — данные были бы неполными. */
export class DigestCursorPageDroppedError extends Error {
    constructor(method: string, afterId: number, context: string) {
        super(
            `${method}: страница после ID ${afterId} (${context}) потеряна — ` +
                'ответ без массива строк. Данные были бы неполными, расчёт остановлен.',
        );
        this.name = 'DigestCursorPageDroppedError';
    }
}

interface CursorStream {
    query: CursorListQuery;
    lastId: number;
    /** Проверка: есть ли строки за ровно набранным потолком. */
    probe: boolean;
}

const rowIdOf = (row: ListElementRow): number => {
    const id = Number(row.ID ?? row['id'] ?? 0);
    return Number.isFinite(id) && id > 0 ? id : 0;
};

const commandOf = (stream: CursorStream, round: number): BatchCommand => ({
    key: `${stream.query.key}_${round}`,
    method: stream.query.method,
    params: {
        filter: { ...stream.query.filter, [CURSOR_FILTER_KEY]: stream.lastId },
        select: [...stream.query.select],
        order: CURSOR_ORDER,
        start: NO_TOTAL_START,
    },
});

/** Списки целиком (до потолка) раундами одной пачки; ключ → строки. */
export async function loadCursorLists(
    api: ListElementsApi,
    queries: readonly CursorListQuery[],
    context: string,
): Promise<Map<string, CursorListResult>> {
    return (await loadCursorListsWith(api, queries, [], context)).lists;
}

/** Списки и ответы прочих команд первого раунда. */
export interface CursorListsWithExtra {
    lists: Map<string, CursorListResult>;
    /** Ответы прочих команд (`extra`) по их ключам. */
    extra: Record<string, unknown>;
}

/**
 * Списки, как `loadCursorLists`, но первый раунд уходит ОДНОЙ пачкой с
 * прочими независимыми командами (`extra`, ключи — не `<список>_<раунд>`):
 * пачка вместо двух. Следующие раунды — только курсоры полных списков.
 * Списков нет — одна пачка из прочих команд; нет ничего — без обращений.
 */
export async function loadCursorListsWith(
    api: ListElementsApi,
    queries: readonly CursorListQuery[],
    extra: readonly BatchCommand[],
    context: string,
): Promise<CursorListsWithExtra> {
    const out = new Map<string, CursorListResult>(
        queries.map(query => [query.key, { rows: [], truncated: false }]),
    );
    let pending: CursorStream[] = queries.map(query => ({
        query,
        lastId: 0,
        probe: false,
    }));
    let extraLeft = extra;
    const extraResult: Record<string, unknown> = {};
    for (let round = 0; pending.length || extraLeft.length; round += 1) {
        const commands = pending.map(stream => commandOf(stream, round));
        const result = await runBatch(
            api,
            [...commands, ...extraLeft],
            context,
        );
        for (const command of extraLeft) {
            extraResult[command.key] = result[command.key];
        }
        extraLeft = [];
        const next: CursorStream[] = [];
        pending.forEach((stream, index) => {
            const page = result[commands[index].key];
            if (!Array.isArray(page)) {
                throw new DigestCursorPageDroppedError(
                    stream.query.method,
                    stream.lastId,
                    context,
                );
            }
            const target = out.get(stream.query.key);
            if (!target) return;
            const rows = page as ListElementRow[];
            if (stream.probe) {
                // Ровно потолок: есть хоть одна строка дальше — обрезано.
                target.truncated = rows.length > 0;
                return;
            }
            const room = stream.query.cap - target.rows.length;
            if (rows.length > room) {
                // Часть страницы за потолком — строки потеряны: обрезано.
                target.rows.push(...rows.slice(0, Math.max(room, 0)));
                target.truncated = true;
                return;
            }
            target.rows.push(...rows);
            const lastId = Math.max(stream.lastId, ...rows.map(rowIdOf));
            const full = rows.length >= KPI_DIGEST_LIST_PAGE_SIZE;
            if (!full || lastId <= stream.lastId) return;
            // Ровно потолок после полной страницы: следующая страница —
            // проверкой в следующем раунде той же пачки (строки не берём).
            const probe = target.rows.length >= stream.query.cap;
            next.push({ ...stream, lastId, probe });
        });
        pending = next;
    }
    return { lists: out, extra: extraResult };
}
