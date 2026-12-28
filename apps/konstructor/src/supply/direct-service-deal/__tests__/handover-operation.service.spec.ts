import { ConflictException, Logger } from '@nestjs/common';
import type { DirectServiceDealResponseDto } from '../dto/direct-service-deal.dto';
import { HandoverOperationService } from '../services/handover-operation.service';
import { makeHandoverRedis } from './handover-redis.fixture';

const KEY = {
    domain: 'gsr.bitrix24.ru',
    sourceDealId: 100,
    operationId: 'операция-1',
    fingerprint: 'данные-1',
};

const RESPONSE: DirectServiceDealResponseDto = {
    dealId: 200,
    action: 'created',
    variantsCopied: 1,
    warnings: [],
};

describe('HandoverOperationService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('повтор с тем же ключом получает готовый ответ, работа идёт один раз', async () => {
        const service = new HandoverOperationService(makeHandoverRedis().redis);
        const work = jest.fn().mockResolvedValue(RESPONSE);

        expect(await service.run(KEY, work)).toEqual(RESPONSE);
        expect(await service.run(KEY, work)).toEqual(RESPONSE);

        expect(work).toHaveBeenCalledTimes(1);
    });

    it('повтор с поправленными данными выполняется заново', async () => {
        const service = new HandoverOperationService(makeHandoverRedis().redis);
        const work = jest.fn().mockResolvedValue(RESPONSE);

        await service.run(KEY, work);
        await service.run({ ...KEY, fingerprint: 'данные-2' }, work);

        expect(work).toHaveBeenCalledTimes(2);
    });

    it('новое окно (другой ключ) выполняется заново', async () => {
        const service = new HandoverOperationService(makeHandoverRedis().redis);
        const work = jest.fn().mockResolvedValue(RESPONSE);

        await service.run(KEY, work);
        await service.run({ ...KEY, operationId: 'операция-2' }, work);

        expect(work).toHaveBeenCalledTimes(2);
    });

    it('передача этой сделки в работе: второй запрос получает отказ', async () => {
        const service = new HandoverOperationService(makeHandoverRedis().redis);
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
        const service = new HandoverOperationService(makeHandoverRedis().redis);

        await expect(
            service.run(KEY, () => Promise.reject(new Error('сбой'))),
        ).rejects.toThrow('сбой');

        expect(await service.run(KEY, () => Promise.resolve(RESPONSE))).toEqual(
            RESPONSE,
        );
    });

    it('Redis недоступен: передача идёт без замка', async () => {
        const { lock, redis } = makeHandoverRedis();
        lock.fail(true);

        expect(
            await new HandoverOperationService(redis).run(KEY, () =>
                Promise.resolve(RESPONSE),
            ),
        ).toEqual(RESPONSE);
    });
});
