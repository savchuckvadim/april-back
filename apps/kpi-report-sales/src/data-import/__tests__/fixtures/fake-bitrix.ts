import { ImportWriteBitrix } from '../../write/import-batch.sender';

/** Ответ команды: значение или ошибка Битрикса. */
export type FakeAnswer = { result: unknown } | { error: string };

export type FakeHandler = (
    method: string,
    params: Record<string, unknown>,
    cmd: string,
) => FakeAnswer;

/**
 * Битрикс в памяти: копит команды как BatchApiService и «выполняет» их
 * обработчиком. failNext — следующая пачка не доходит (обрыв), но при
 * executeAnyway Битрикс её всё же выполнил (таймаут после записи).
 */
export class FakeBitrix implements ImportWriteBitrix {
    readonly batches: {
        cmd: string;
        method: string;
        params: Record<string, unknown>;
    }[][] = [];
    readonly calls: { method: string; params: Record<string, unknown> }[] = [];
    private queue: {
        cmd: string;
        method: string;
        params: Record<string, unknown>;
    }[] = [];
    failNext: { executeAnyway: boolean } | null = null;

    constructor(
        private readonly handler: FakeHandler,
        private readonly callHandler: (
            method: string,
            params: Record<string, unknown>,
        ) => unknown = () => ({ result: true }),
    ) {}

    api = {
        call: (method: string, data: Record<string, unknown>) => {
            this.calls.push({ method, params: data });
            return Promise.resolve(this.callHandler(method, data));
        },
        addCmdBatch: (
            cmd: string,
            method: string,
            query: Record<string, unknown>,
        ) => {
            this.queue.push({ cmd, method, params: query });
        },
        callBatchWithConcurrency: () => {
            const batch = this.queue;
            this.queue = [];
            const fail = this.failNext;
            this.failNext = null;
            const result: Record<string, unknown> = {};
            const errors: Record<string, unknown> = {};
            if (!fail || fail.executeAnyway) {
                this.batches.push(batch);
                for (const { cmd, method, params } of batch) {
                    const answer = this.handler(method, params, cmd);
                    if ('error' in answer)
                        errors[cmd] = { error_description: answer.error };
                    else result[cmd] = answer.result;
                }
            }
            if (fail) return Promise.reject(new Error('socket hang up'));
            return Promise.resolve([{ result, result_error: errors }]);
        },
    };

    /** Все выполненные команды метода. */
    executed(method: string) {
        return this.batches.flat().filter(c => c.method === method);
    }
}

/** Обработчик «как Битрикс»: add — новый ID, list — по хранилищу меток. */
export const crmMemory = () => {
    let seq = 1000;
    const rows: {
        entity: string;
        id: number;
        fields: Record<string, unknown>;
    }[] = [];
    const entityOf = (method: string) => method.split('.')[1];
    const handler: FakeHandler = (method, params) => {
        const entity = entityOf(method);
        if (method.endsWith('.add')) {
            const id = ++seq;
            rows.push({
                entity,
                id,
                fields: (params.fields ?? {}) as Record<string, unknown>,
            });
            return { result: id };
        }
        if (method.endsWith('.update')) return { result: true };
        if (method.endsWith('.delete')) {
            const at = rows.findIndex(
                r => r.entity === entity && r.id === params.id,
            );
            if (at >= 0) rows.splice(at, 1);
            return { result: true };
        }
        if (method.endsWith('.list')) {
            const filter = (params.filter ?? {}) as Record<string, unknown>;
            const found = rows.filter(
                row =>
                    row.entity === entity &&
                    Object.entries(filter).every(([key, wanted]) => {
                        const value = key === 'ID' ? row.id : row.fields[key];
                        return Array.isArray(wanted)
                            ? wanted.map(String).includes(String(value))
                            : String(wanted) === String(value);
                    }),
            );
            return {
                result: found.map(r => ({ ID: String(r.id), ...r.fields })),
            };
        }
        return { result: true };
    };
    return { handler, rows };
};
