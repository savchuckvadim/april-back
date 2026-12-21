import { Injectable, Logger, Optional } from '@nestjs/common';
import { RedisJsonCache } from '@lib/core/redis/redis-json-cache';
import { RedisService } from '@lib/core/redis/redis.service';
import type { KonstructorInvoiceGenerateResponseDto } from '../dto/invoice-generate.dto';

const KEY_PREFIX = 'konstructor:invoice-generate:';

/** Замок живёт дольше самой долгой выдачи, но не вечно: упавший процесс его не держит. */
const LOCK_TTL_SEC = 300;

/** Готовый ответ хранится, чтобы повтор запроса получил тот же результат. */
const RESULT_TTL_SEC = 15 * 60;

/** Одно нажатие «Выставить»: портал, сделка и ключ операции от фронта. */
export interface InvoiceOperationKey {
    readonly domain: string;
    readonly dealId: number;
    readonly operationId: string;
}

/** Что делать запросу: выдавать, отдать готовый ответ или отказать (идёт первый запрос). */
export type InvoiceOperationStart =
    | { readonly state: 'acquired' }
    | { readonly state: 'in-progress' }
    | {
          readonly state: 'done';
          readonly response: KonstructorInvoiceGenerateResponseDto;
      };

const isResponse = (
    value: unknown,
): value is KonstructorInvoiceGenerateResponseDto =>
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as { invoices?: unknown }).invoices) &&
    Array.isArray((value as { warnings?: unknown }).warnings);

/**
 * Идемпотентность выдачи счёта: короткий замок и кэш ответа в Redis по
 * `domain + dealId + operationId`.
 *
 * - первый запрос берёт замок и выдаёт счёт;
 * - повтор, пока первый в работе, получает отказ (409);
 * - повтор после готовности получает сохранённый ответ без новой выдачи;
 * - упавшая выдача замок снимает: повторить можно сразу.
 *
 * Redis недоступен: идём без замка (предупреждение в лог). Выдача счёта
 * важнее защиты от двойного нажатия.
 */
@Injectable()
export class InvoiceOperationService {
    private readonly logger = new Logger(InvoiceOperationService.name);
    private readonly results: RedisJsonCache<KonstructorInvoiceGenerateResponseDto>;

    constructor(@Optional() private readonly redis?: RedisService) {
        this.results = new RedisJsonCache(redis, {
            name: 'konstructor-invoice-generate',
            ttlSec: RESULT_TTL_SEC,
            guard: isResponse,
        });
    }

    async begin(key: InvoiceOperationKey): Promise<InvoiceOperationStart> {
        const done = await this.results.get(this.resultKey(key));
        if (done) return { state: 'done', response: done };
        if (!this.redis) return { state: 'acquired' };

        let locked: string | null;
        try {
            locked = await this.redis
                .getClient()
                .set(this.lockKey(key), '1', 'EX', LOCK_TTL_SEC, 'NX');
        } catch (error) {
            this.logger.warn(
                `${key.domain}: замок выдачи счёта недоступен, выдача без защиты от повтора: ${reasonOf(error)}`,
            );
            return { state: 'acquired' };
        }
        if (locked === null) return { state: 'in-progress' };

        // первый мог успеть записать ответ и снять замок между двумя чтениями
        const raced = await this.results.get(this.resultKey(key));
        if (raced) {
            await this.release(key);
            return { state: 'done', response: raced };
        }
        return { state: 'acquired' };
    }

    /** Ответ готов: сохраняем его для повторов и снимаем замок. */
    async complete(
        key: InvoiceOperationKey,
        response: KonstructorInvoiceGenerateResponseDto,
    ): Promise<void> {
        await this.results.set(this.resultKey(key), response);
        await this.release(key);
    }

    /** Выдача не удалась: замок снимается, повтор разрешён. */
    async release(key: InvoiceOperationKey): Promise<void> {
        if (!this.redis) return;
        try {
            await this.redis.getClient().del(this.lockKey(key));
        } catch (error) {
            this.logger.warn(
                `${key.domain}: замок выдачи счёта не снят (сам истечёт через ${LOCK_TTL_SEC} с): ${reasonOf(error)}`,
            );
        }
    }

    private lockKey(key: InvoiceOperationKey): string {
        return `${KEY_PREFIX}lock:${this.suffix(key)}`;
    }

    private resultKey(key: InvoiceOperationKey): string {
        return `${KEY_PREFIX}result:${this.suffix(key)}`;
    }

    private suffix(key: InvoiceOperationKey): string {
        return `${key.domain}:${key.dealId}:${key.operationId}`;
    }
}

const reasonOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
