import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { ListElementRow } from '../../lib/list-elements-batch.util';

/** Команда батча к списку Битрикса. */
export interface FakeListCommand {
    key: string;
    method: string;
    params: Record<string, unknown>;
}

/** Ответ на команду: все строки под фильтром (страницу режет фикстура). */
export interface FakeListAnswer {
    /** null — ответ без массива (дроп rate-limiter). */
    rows?: readonly ListElementRow[] | null;
    /** total команды со `start` не -1; не задан — число строк. */
    total?: number;
    /** Команда пропала из ответа (контроль полноты). */
    drop?: boolean;
}

const PAGE_SIZE = 50;

/** Записи списка с ID подряд, начиная с `from`. */
export const listRows = (
    from: number,
    count: number,
    props: Record<string, unknown> = {},
): ListElementRow[] =>
    Array.from({ length: count }, (_, index) => ({
        ID: String(from + index),
        ...props,
    }));

/** Страница как у Битрикса: после курсора `>ID`, по 50 строк. */
const pageOf = (
    rows: readonly ListElementRow[],
    params: Record<string, unknown>,
): ListElementRow[] => {
    const filter = (params.filter ?? {}) as Record<string, unknown>;
    const after = Number(filter['>ID'] ?? 0);
    return rows.filter(row => Number(row.ID) > after).slice(0, PAGE_SIZE);
};

/**
 * Битрикс со списком в памяти: копит команды инстанса и отвечает на батч.
 * `start: -1` — без total, как у настоящего. `batches` — ушедшие батчи по
 * порядку.
 */
export function createFakeListBitrix(
    answerOf: (command: FakeListCommand) => FakeListAnswer,
) {
    let pending: FakeListCommand[] = [];
    const batches: FakeListCommand[][] = [];
    const api = {
        addCmdBatch: jest.fn<void, [string, string, Record<string, unknown>]>(
            (key, method, params) => {
                pending.push({ key, method, params });
            },
        ),
        callBatchWithConcurrency: jest.fn(() => {
            const commands = pending;
            pending = [];
            batches.push(commands);
            const result: Record<string, unknown> = {};
            const totals: Record<string, number> = {};
            for (const command of commands) {
                const { rows = [], total, drop } = answerOf(command);
                if (drop) continue;
                result[command.key] =
                    rows === null ? { time: {} } : pageOf(rows, command.params);
                if (command.params.start === -1) continue;
                totals[command.key] = total ?? rows?.length ?? 0;
            }
            return Promise.resolve([
                {
                    result,
                    result_total: totals,
                    result_error: [],
                    result_next: [],
                } as unknown as IBitrixBatchResponseResult,
            ]);
        }),
    };
    return { api, batches };
}
