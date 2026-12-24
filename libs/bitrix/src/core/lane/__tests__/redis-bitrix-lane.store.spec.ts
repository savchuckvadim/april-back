import { RedisService } from '@/core/redis/redis.service';
import {
    BITRIX_LANE_KEY_TTL_MS,
    BITRIX_LANE_WAITER_TTL_MS,
    bitrixLaneKeys,
} from '../bitrix-portal-lane.config';
import {
    LEAVE_QUEUE_LUA,
    MARK_INTERACTIVE_LUA,
    RELEASE_SLOT_LUA,
    TAKE_SLOT_LUA,
    UNMARK_INTERACTIVE_LUA,
} from '../bitrix-lane.lua';
import { BITRIX_LANE_TAKE } from '../bitrix-lane.store';
import { RedisBitrixLaneStore } from '../redis-bitrix-lane.store';

/**
 * Хранилище места в Redis: какие скрипты с какими ключами и аргументами
 * уходят, как читается ответ. Ошибки Redis наружу — их разбирает сервис.
 */

const DOMAIN = 'portal.bitrix24.ru';
const KEYS = bitrixLaneKeys(DOMAIN);

/** reply — ответ скрипта; Error — Redis отказал. */
const makeStore = (reply: unknown) => {
    const evalMock = jest.fn((...args: unknown[]) => {
        void args;
        return reply instanceof Error
            ? Promise.reject(reply)
            : Promise.resolve(reply);
    });
    const redis = {
        getClient: () => ({ eval: evalMock }),
    } as unknown as RedisService;
    return { store: new RedisBitrixLaneStore(redis), evalMock };
};

describe('RedisBitrixLaneStore', () => {
    it('попытка фона: один скрипт с пятью ключами портала', async () => {
        const { store, evalMock } = makeStore('taken');

        const result = await store.takeSlot({
            domain: DOMAIN,
            token: 't1',
            nowMs: 1_000,
            leaseMs: 35_000,
        });

        expect(result).toBe(BITRIX_LANE_TAKE.taken);
        expect(evalMock).toHaveBeenCalledWith(
            TAKE_SLOT_LUA,
            5,
            KEYS.slot,
            KEYS.interactive,
            KEYS.queue,
            KEYS.alive,
            KEYS.seq,
            '1000',
            't1',
            '35000',
            String(BITRIX_LANE_WAITER_TTL_MS),
            String(BITRIX_LANE_KEY_TTL_MS),
        );
    });

    it.each(['queued', 'interactive', 'busy'])(
        'ответ «%s» читается как есть',
        async reply => {
            const { store } = makeStore(reply);

            await expect(
                store.takeSlot({
                    domain: DOMAIN,
                    token: 't',
                    nowMs: 0,
                    leaseMs: 1,
                }),
            ).resolves.toBe(reply);
        },
    );

    it('неожиданный ответ — «занято»: подождать и спросить ещё раз', async () => {
        const { store } = makeStore(42);

        await expect(
            store.takeSlot({
                domain: DOMAIN,
                token: 't',
                nowMs: 0,
                leaseMs: 1,
            }),
        ).resolves.toBe(BITRIX_LANE_TAKE.busy);
    });

    it('освобождение — только своё место', async () => {
        const own = makeStore(1);
        const foreign = makeStore(0);

        await expect(own.store.releaseSlot(DOMAIN, 't1')).resolves.toBe(true);
        await expect(foreign.store.releaseSlot(DOMAIN, 't1')).resolves.toBe(
            false,
        );
        expect(own.evalMock).toHaveBeenCalledWith(
            RELEASE_SLOT_LUA,
            1,
            KEYS.slot,
            't1',
        );
    });

    it('выход из очереди и отметки человека — свои скрипты и ключи', async () => {
        const { store, evalMock } = makeStore(1);

        await store.leaveQueue(DOMAIN, 't1');
        await store.markInteractive({
            domain: DOMAIN,
            token: 'h1',
            nowMs: 5,
            leaseMs: 35_000,
        });
        await store.unmarkInteractive(DOMAIN, 'h1');

        expect(evalMock.mock.calls).toEqual([
            [LEAVE_QUEUE_LUA, 2, KEYS.queue, KEYS.alive, 't1'],
            [MARK_INTERACTIVE_LUA, 1, KEYS.interactive, '5', 'h1', '35000'],
            [UNMARK_INTERACTIVE_LUA, 1, KEYS.interactive, 'h1'],
        ]);
    });

    it('ошибка Redis уходит наружу — без очереди решает сервис', async () => {
        const { store } = makeStore(new Error('Connection is closed.'));

        await expect(
            store.takeSlot({
                domain: DOMAIN,
                token: 't',
                nowMs: 0,
                leaseMs: 1,
            }),
        ).rejects.toThrow('Connection is closed.');
    });
});
