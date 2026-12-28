import {
    ConflictException,
    Injectable,
    Logger,
    Optional,
} from '@nestjs/common';
import { RedisJsonCache } from '@lib/core/redis/redis-json-cache';
import { acquireRedisLock, HeldRedisLock } from '@lib/core/redis/redis-lock';
import { RedisService } from '@lib/core/redis/redis.service';
import { getErrorString } from '@lib/shared';
import { DirectServiceDealResponseDto } from '../dto/direct-service-deal.dto';

const KEY_PREFIX = 'konstructor:service-handover:';

/** Срок замка без продления: столько он живёт после падения процесса. */
const LOCK_TTL_MS = 60_000;

/** Готовый ответ хранится, чтобы повтор запроса получил тот же результат. */
const RESULT_TTL_SEC = 60 * 60;

export const HANDOVER_IN_PROGRESS =
    'Передача этой сделки уже идёт. Подождите минуту и откройте окно снова';

/** Одна передача: портал, исходная сделка, ключ открытого окна и данные. */
export interface HandoverOperationKey {
    readonly domain: string;
    readonly sourceDealId: number;
    readonly operationId: string;
    /** Отпечаток тела запроса: с другими данными готовый ответ не подходит. */
    readonly fingerprint: string;
}

const isResponse = (value: unknown): value is DirectServiceDealResponseDto =>
    typeof value === 'object' &&
    value !== null &&
    Number((value as { dealId?: unknown }).dealId) > 0 &&
    Array.isArray((value as { warnings?: unknown }).warnings);

/**
 * Защита от второй сервисной сделки при повторе запроса.
 *
 * Замок один на исходную сделку: двойное нажатие и второй сотрудник получают
 * отказ (409), пока первая передача в работе. Готовый ответ хранится по ключу
 * окна и отпечатку данных: если браузер его не дождался, точный повтор вернёт
 * тот же ответ, а повтор с правками выполнится заново в той же сделке.
 *
 * Redis недоступен: передача идёт без защиты, в логе предупреждение.
 */
@Injectable()
export class HandoverOperationService {
    private readonly logger = new Logger(HandoverOperationService.name);
    private readonly results: RedisJsonCache<DirectServiceDealResponseDto>;

    constructor(@Optional() private readonly redis?: RedisService) {
        this.results = new RedisJsonCache(redis, {
            name: 'konstructor-service-handover',
            ttlSec: RESULT_TTL_SEC,
            guard: isResponse,
        });
    }

    async run(
        key: HandoverOperationKey,
        work: () => Promise<DirectServiceDealResponseDto>,
    ): Promise<DirectServiceDealResponseDto> {
        const resultKey = `${KEY_PREFIX}result:${key.domain}:${key.sourceDealId}:${key.operationId}:${key.fingerprint}`;
        const lock = await this.lock(key);
        try {
            const saved = await this.results.get(resultKey);
            if (saved) return saved;
            const response = await work();
            await this.results.set(resultKey, response);
            return response;
        } finally {
            await lock?.release();
        }
    }

    /** Занятый замок — отказ; Redis не ответил — работа без замка. */
    private async lock(
        key: HandoverOperationKey,
    ): Promise<HeldRedisLock | undefined> {
        if (!this.redis) return undefined;
        let lock: HeldRedisLock | null;
        try {
            lock = await acquireRedisLock(this.redis.getClient(), {
                key: `${KEY_PREFIX}lock:${key.domain}:${key.sourceDealId}`,
                ttlMs: LOCK_TTL_MS,
                logger: this.logger,
            });
        } catch (error) {
            this.logger.warn(
                `${key.domain}: замок передачи сделки ${key.sourceDealId} недоступен, идём без защиты от повтора: ${getErrorString(error)}`,
            );
            return undefined;
        }
        if (!lock) throw new ConflictException(HANDOVER_IN_PROGRESS);
        return lock;
    }
}
