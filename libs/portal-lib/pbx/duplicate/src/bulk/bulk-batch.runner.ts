import type { IBitrixBatchResponseResult } from '@lib/bitrix/core/interface/bitrix-api-http.intterface';
import {
    BulkDuplicateCancelledError,
    BulkDuplicatePhase,
    BulkDuplicateRunOptions,
} from './bulk-duplicate.types';
import { BulkCommand } from './bulk-search-plan.builder';
import { chunked } from './bulk-value.util';

/** То, что раннеру нужно от bitrix-инстанса домена. */
export interface BulkBatchBitrix {
    api: {
        addCmdBatch(
            cmd: string,
            method: string,
            query: Record<string, unknown>,
        ): void;
        callBatchWithConcurrency(
            limit?: number,
            options?: { strict?: boolean },
        ): Promise<IBitrixBatchResponseResult[]>;
    };
}

export interface BulkBatchOutcome {
    results: Map<string, unknown>;
    /** Ошибки отдельных команд (`result_error`): cmd → текст. */
    errors: Map<string, string>;
}

/** Максимум команд в batch-запросе Битрикса. */
export const BITRIX_BATCH_LIMIT = 50;
/** Повторов пачки, не дошедшей до портала (обрыв, таймаут). */
const DELIVERY_ATTEMPTS = 2;

const defaultSleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Пачки команд одного bitrix-инстанса — по одной HTTP-пачке за раз, с паузой
 * между ними. Не @Injectable: создаётся на прогон под инстанс своего домена
 * (CLAUDE.md: без `this.bitrix` в сервисах). Команды кладутся в очередь
 * инстанса и тут же отправляются — синхронно, без await между add и call,
 * поэтому в пачку не попадёт ничего чужого.
 */
export class BulkBatchRunner {
    private requests = 0;
    private commands = 0;
    private started = false;
    private readonly batchSize: number;
    private readonly sleep: (ms: number) => Promise<void>;

    constructor(
        private readonly bitrix: BulkBatchBitrix,
        private readonly options: BulkDuplicateRunOptions,
    ) {
        this.batchSize = Math.min(
            BITRIX_BATCH_LIMIT,
            Math.max(1, Math.floor(options.batchSize) || BITRIX_BATCH_LIMIT),
        );
        this.sleep = options.sleep ?? defaultSleep;
    }

    get stats(): { requests: number; commands: number } {
        return { requests: this.requests, commands: this.commands };
    }

    async run(
        commands: readonly BulkCommand[],
        phase: BulkDuplicatePhase,
    ): Promise<BulkBatchOutcome> {
        const outcome: BulkBatchOutcome = {
            results: new Map(),
            errors: new Map(),
        };
        let done = 0;
        for (const chunk of chunked(commands, this.batchSize)) {
            if (await this.options.isCancelled?.()) {
                throw new BulkDuplicateCancelledError();
            }
            const response = await this.send(chunk);
            this.collect(response, outcome);
            done += chunk.length;
            this.commands += chunk.length;
            await this.options.onProgress?.({
                phase,
                done,
                total: commands.length,
                requests: this.requests,
            });
        }
        return outcome;
    }

    private async send(
        chunk: readonly BulkCommand[],
    ): Promise<IBitrixBatchResponseResult[]> {
        let lastError: unknown;
        for (let attempt = 1; attempt <= DELIVERY_ATTEMPTS; attempt++) {
            await this.pause();
            for (const command of chunk) {
                this.bitrix.api.addCmdBatch(
                    command.cmd,
                    command.method,
                    command.params,
                );
            }
            this.requests++;
            try {
                // strict: не дошедшая пачка — исключение, а не «ничего не
                // нашлось»: иначе дубль выглядел бы новой компанией.
                return await this.bitrix.api.callBatchWithConcurrency(1, {
                    strict: true,
                });
            } catch (error) {
                lastError = error;
            }
        }
        const reason =
            lastError instanceof Error ? lastError.message : String(lastError);
        throw new Error(
            `Битрикс не ответил на пачку проверки дублей (${DELIVERY_ATTEMPTS} попытки): ${reason}`,
        );
    }

    /** Пауза перед каждой пачкой, кроме самой первой за прогон. */
    private async pause(): Promise<void> {
        if (this.started && this.options.pauseMs > 0) {
            await this.sleep(this.options.pauseMs);
        }
        this.started = true;
    }

    private collect(
        response: readonly IBitrixBatchResponseResult[],
        outcome: BulkBatchOutcome,
    ): void {
        for (const chunk of response) {
            const rows = (chunk?.result ?? {}) as Record<string, unknown>;
            for (const [cmd, value] of Object.entries(rows)) {
                outcome.results.set(cmd, value);
            }
            const errors = chunk?.result_error;
            if (errors && !Array.isArray(errors)) {
                for (const [cmd, error] of Object.entries(errors)) {
                    outcome.errors.set(cmd, errorText(error));
                }
            }
        }
    }
}

function errorText(error: unknown): string {
    if (error && typeof error === 'object') {
        const { error_description: description, error: code } = error as {
            error_description?: unknown;
            error?: unknown;
        };
        if (typeof description === 'string' && description) return description;
        if (typeof code === 'string' && code) return code;
    }
    return String(error);
}
