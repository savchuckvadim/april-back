import {
    collectBatchAnswers,
    ImportBatchAnswers,
    ImportBatchChunk,
} from '@lib/data-import';

/** То, что записи нужно от bitrix-инстанса домена. */
export interface ImportWriteBitrix {
    api: {
        call(method: string, data: Record<string, unknown>): Promise<unknown>;
        addCmdBatch(
            cmd: string,
            method: string,
            query: Record<string, unknown>,
        ): void;
        callBatchWithConcurrency(
            limit?: number,
            options?: { strict?: boolean },
        ): Promise<readonly ImportBatchChunk[]>;
    };
}

/** Команда для отправки пачкой. */
export interface ImportBatchCommand {
    cmd: string;
    method: string;
    params: Record<string, unknown>;
}

/** Максимум команд в batch-запросе Битрикса. */
export const IMPORT_BATCH_LIMIT = 50;

const defaultSleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Одна HTTP-пачка за раз, с паузой между пачками. Не @Injectable: живёт
 * прогон и держит инстанс своего домена. Команды кладутся в очередь
 * инстанса и отправляются синхронно, без await между add и call — чужое в
 * пачку не попадёт (инстанс общий на домен).
 *
 * Повторов здесь нет: недошедшая пачка ЗАПИСИ могла выполниться, повтор
 * решает вызывающий после проверки по метке загрузки.
 */
export class ImportBatchSender {
    private requestCount = 0;
    private started = false;

    constructor(
        private readonly bitrix: ImportWriteBitrix,
        private readonly pauseMs: number,
        private readonly sleep: (ms: number) => Promise<void> = defaultSleep,
    ) {}

    get requests(): number {
        return this.requestCount;
    }

    async send(
        commands: readonly ImportBatchCommand[],
    ): Promise<ImportBatchAnswers> {
        if (!commands.length) {
            return { results: new Map(), errors: new Map() };
        }
        if (commands.length > IMPORT_BATCH_LIMIT) {
            throw new Error(
                `В пачке ${commands.length} команд — больше ${IMPORT_BATCH_LIMIT}`,
            );
        }
        await this.pause();
        for (const command of commands) {
            this.bitrix.api.addCmdBatch(
                command.cmd,
                command.method,
                command.params,
            );
        }
        this.requestCount++;
        // strict: недошедшая пачка — исключение, а не «пустой ответ».
        const chunks = await this.bitrix.api.callBatchWithConcurrency(1, {
            strict: true,
        });
        return collectBatchAnswers(chunks);
    }

    /** Команды любой длины — пачками по limit (без $result между ними). */
    async sendAll(
        commands: readonly ImportBatchCommand[],
        limit: number,
    ): Promise<ImportBatchAnswers> {
        const all: ImportBatchAnswers = {
            results: new Map(),
            errors: new Map(),
        };
        const step = Math.max(1, Math.min(IMPORT_BATCH_LIMIT, limit));
        for (let i = 0; i < commands.length; i += step) {
            const answers = await this.send(commands.slice(i, i + step));
            answers.results.forEach((value, cmd) =>
                all.results.set(cmd, value),
            );
            answers.errors.forEach((value, cmd) => all.errors.set(cmd, value));
        }
        return all;
    }

    private async pause(): Promise<void> {
        if (this.started && this.pauseMs > 0) await this.sleep(this.pauseMs);
        this.started = true;
    }
}
