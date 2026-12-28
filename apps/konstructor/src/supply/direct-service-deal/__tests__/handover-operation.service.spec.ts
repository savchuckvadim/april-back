import { ConflictException, Logger } from '@nestjs/common';
import type { RedisService } from '@lib/core/redis/redis.service';
import { createInMemoryLockRedis } from '@lib/core/redis/testing/in-memory-lock-redis';
import { createInMemoryRedis } from '@lib/core/redis/testing/in-memory-redis';
import type { DirectServiceDealResponseDto } from '../dto/direct-service-deal.dto';
import { HandoverOperationService } from '../services/handover-operation.service';

const KEY = {
    domain: 'gsr.bitrix24.ru',
    sourceDealId: 100,
    operationId: 'операция-1',
};

const RESPONSE: DirectServiceDealResponseDto = {
    dealId: 200,
    action: 'created',
    variantsCopied: 1,
    warnings: [],
};

/** Замки и ответы в одном Redis: у каждой заготовки только свои команды. */
const makeRedis = () => {
    const cache = createInMemoryRedis();
    const lock = createInMemoryLockRedis();
    const answers = cache.redis.getClient();
    const client = {
        status: 'ready',
        get: (key: string) => answers.get(key),
        set: (key: string, ...rest: never[]) =>
            (key.includes(':lock:')
                ? (lock.client.set as (...args: unknown[]) => unknown)
                : (answers.set.bind(answers) as (
                      ...args: unknown[]
                  ) => unknown))(key, ...rest),
        eval: (...args: never[]) =>
            (lock.client.eval as (...params: unknown[]) => unknown)(...args),
    };
    return {
        lock,
        redis: { getClient: () => client } as unknown as RedisService,
    };
};

describe('HandoverOperationService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('повтор с тем же ключом получает готовый ответ, работа идёт один раз', async () => {
        const service = new HandoverOperationService(makeRedis().redis);
        const work = jest.fn().mockResolvedValue(RESPONSE);

        expect(await service.run(KEY, work)).toEqual(RESPONSE);
        expect(await service.run(KEY, work)).toEqual(RESPONSE);

        expect(work).toHaveBeenCalledTimes(1);
    });

    it('новое окно (другой ключ) выполняется заново', async () => {
        const service = new HandoverOperationService(makeRedis().redis);
        const work = jest.fn().mockResolvedValue(RESPONSE);

        await service.run(KEY, work);
        await service.run({ ...KEY, operationId: 'операция-2' }, work);

        expect(work).toHaveBeenCalledTimes(2);
    });

    it('передача этой сделки в работе: второй запрос получает отказ', async () => {
        const service = new HandoverOperationService(makeRedis().redis);
        let finish: (value: DirectServiceDealResponseDto) => void = () =>
            undefined;
        const first = service.run(
            KEY,
            () => new Promise(resolve => (finish = resolve)),
        );
        await new Promise(resolve => setImmediate(resolve));
        const second = jest.fn();

        await expect(
            service.run({ ...KEY, operationId: 'операция-2' }, second),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(second).not.toHaveBeenCalled();

        finish(RESPONSE);
        expect(await first).toEqual(RESPONSE);
    });

    it('упавшая передача снимает замок: повторить можно сразу', async () => {
        const service = new HandoverOperationService(makeRedis().redis);

        await expect(
            service.run(KEY, () => Promise.reject(new Error('сбой'))),
        ).rejects.toThrow('сбой');

        expect(await service.run(KEY, () => Promise.resolve(RESPONSE))).toEqual(
            RESPONSE,
        );
    });

    it('Redis недоступен: передача идёт без замка', async () => {
        const { lock, redis } = makeRedis();
        lock.fail(true);

        expect(
            await new HandoverOperationService(redis).run(KEY, () =>
                Promise.resolve(RESPONSE),
            ),
        ).toEqual(RESPONSE);
    });
});
