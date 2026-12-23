import { Injectable } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    BITRIX_LANE_KEY_TTL_MS,
    BITRIX_LANE_WAITER_TTL_MS,
    bitrixLaneKeys,
} from './bitrix-portal-lane.config';
import {
    LEAVE_QUEUE_LUA,
    MARK_INTERACTIVE_LUA,
    RELEASE_SLOT_LUA,
    TAKE_SLOT_LUA,
    UNMARK_INTERACTIVE_LUA,
} from './bitrix-lane.lua';
import {
    BITRIX_LANE_TAKE,
    BitrixLaneMarkInput,
    BitrixLaneStore,
    BitrixLaneTake,
    BitrixLaneTakeInput,
} from './bitrix-lane.store';

const TAKE_RESULTS: ReadonlySet<string> = new Set(
    Object.values(BITRIX_LANE_TAKE),
);

/**
 * Место фона портала в Redis: один экземпляр на все наши приложения и
 * процессы. Ошибки Redis не глушит — решает сервис места.
 */
@Injectable()
export class RedisBitrixLaneStore extends BitrixLaneStore {
    constructor(private readonly redis: RedisService) {
        super();
    }

    async takeSlot(input: BitrixLaneTakeInput): Promise<BitrixLaneTake> {
        const keys = bitrixLaneKeys(input.domain);
        const result = await this.eval(
            TAKE_SLOT_LUA,
            [keys.slot, keys.interactive, keys.queue, keys.alive, keys.seq],
            [
                String(input.nowMs),
                input.token,
                String(input.leaseMs),
                String(BITRIX_LANE_WAITER_TTL_MS),
                String(BITRIX_LANE_KEY_TTL_MS),
            ],
        );
        // Неожиданный ответ — как «занято»: подождём и спросим ещё раз.
        return typeof result === 'string' && TAKE_RESULTS.has(result)
            ? (result as BitrixLaneTake)
            : BITRIX_LANE_TAKE.busy;
    }

    async releaseSlot(domain: string, token: string): Promise<boolean> {
        const released = await this.eval(
            RELEASE_SLOT_LUA,
            [bitrixLaneKeys(domain).slot],
            [token],
        );
        return Number(released) === 1;
    }

    async leaveQueue(domain: string, token: string): Promise<void> {
        const keys = bitrixLaneKeys(domain);
        await this.eval(LEAVE_QUEUE_LUA, [keys.queue, keys.alive], [token]);
    }

    async markInteractive(input: BitrixLaneMarkInput): Promise<void> {
        await this.eval(
            MARK_INTERACTIVE_LUA,
            [bitrixLaneKeys(input.domain).interactive],
            [String(input.nowMs), input.token, String(input.leaseMs)],
        );
    }

    async unmarkInteractive(domain: string, token: string): Promise<void> {
        await this.eval(
            UNMARK_INTERACTIVE_LUA,
            [bitrixLaneKeys(domain).interactive],
            [token],
        );
    }

    private eval(
        script: string,
        keys: readonly string[],
        args: readonly string[],
    ): Promise<unknown> {
        return this.redis
            .getClient()
            .eval(script, keys.length, ...keys, ...args);
    }
}
