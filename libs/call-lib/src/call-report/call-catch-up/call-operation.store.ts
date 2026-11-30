import { Injectable } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import {
    CALL_OPERATION_LOCK_TTL_SEC,
    CALL_OPERATION_TTL_SEC,
    callCatchUpLockKey,
    callOperationKey,
    parseCallOperationState,
    type CallOperationState,
} from './call-operation.types';

/** Снять замок, только если он наш: сравнить и удалить одним шагом. */
const RELEASE_IF_OWNER = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

/** Итог попытки взять замок портала. */
export type CallCatchUpLockResult =
    | { acquired: true }
    | { acquired: false; holder: string | null };

/**
 * Состояние операций над звонками и замок догона портала в Redis: админка
 * пишет «в очереди» и читает на опросе, воркер event-sales пишет ход и итог.
 * Состояние живёт сутки.
 */
@Injectable()
export class CallOperationStore {
    constructor(private readonly redisService: RedisService) {}

    async write<TResult>(
        state: CallOperationState<TResult>,
    ): Promise<CallOperationState<TResult>> {
        await this.redisService
            .getClient()
            .set(
                callOperationKey(state.operationId),
                JSON.stringify(state),
                'EX',
                CALL_OPERATION_TTL_SEC,
            );
        return state;
    }

    /** null — операции с таким номером нет или срок хранения вышел. */
    async read<TResult>(
        operationId: string,
    ): Promise<CallOperationState<TResult> | null> {
        return parseCallOperationState<TResult>(
            await this.redisService
                .getClient()
                .get(callOperationKey(operationId)),
        );
    }

    /** Взять замок догона портала; занят — вернуть номер операции-владельца. */
    async acquireCatchUpLock(
        domain: string,
        operationId: string,
    ): Promise<CallCatchUpLockResult> {
        const redis = this.redisService.getClient();
        const key = callCatchUpLockKey(domain);
        const taken = await redis.set(
            key,
            operationId,
            'EX',
            CALL_OPERATION_LOCK_TTL_SEC,
            'NX',
        );
        if (taken !== null) return { acquired: true };
        return { acquired: false, holder: await redis.get(key) };
    }

    /** Снять замок догона, только если он взят этой операцией. */
    async releaseCatchUpLock(
        domain: string,
        operationId: string,
    ): Promise<void> {
        await this.redisService
            .getClient()
            .eval(RELEASE_IF_OWNER, 1, callCatchUpLockKey(domain), operationId);
    }
}
