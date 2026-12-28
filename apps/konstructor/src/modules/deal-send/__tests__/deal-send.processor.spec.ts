import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { PBXService } from '@lib/pbx';
import { DealCreateJobDto } from '../dto/deal-create-job.dto';
import { DealSendJobDto } from '../dto/deal-send-job.dto';
import { DealCreateRejectedException } from '../lib/deal-create-rejected.exception';
import { DealWriteRejectedException } from '../lib/deal-write-rejected.exception';
import { OpenCompanyDealException } from '../lib/open-company-deal.exception';
import { DealSendProcessor } from '../processor/deal-send.processor';
import { DealCreateJobService } from '../services/deal-create-job.service';
import { DealSendLatestService } from '../services/deal-send-latest.service';
import {
    bitrixError,
    DOMAIN,
    makeRedis,
    REQUEST_KEY,
} from './deal-send.fixtures';

const OPERATION_ID = '6f2c1d4e-8a7b-4c3d-9e1f-0a1b2c3d4e5f';
const LATEST_KEY = `konstructor:deal-send:latest:${DOMAIN}:deal:217301`;

const makeProcessor = () => {
    const bitrix = {
        deal: { update: jest.fn().mockResolvedValue({ result: true }) },
        productRow: { set: jest.fn().mockResolvedValue({ result: true }) },
    };
    const redis = makeRedis();
    const createJob = { run: jest.fn() };
    const processor = new DealSendProcessor(
        {
            init: jest.fn().mockResolvedValue({ bitrix }),
        } as unknown as PBXService,
        new DealSendLatestService(redis.service),
        createJob as unknown as DealCreateJobService,
    );
    return { processor, bitrix, redis, createJob };
};

const job = (extra: Record<string, unknown> = {}): Job<DealSendJobDto> =>
    ({
        id: OPERATION_ID,
        name: 'konstructor-deal-send',
        attemptsMade: 0,
        opts: { attempts: 4 },
        data: {
            domain: DOMAIN,
            dealId: 217301,
            fields: { UF_CRM_1: 'Гарант-Офис' },
            productRows: [{ productName: 'Гарант-Офис', price: 7000 }],
        },
        ...extra,
    }) as unknown as Job<DealSendJobDto>;

const createJobOf = (extra: Record<string, unknown> = {}) => {
    const discard = jest.fn().mockResolvedValue(undefined);
    return {
        discard,
        job: {
            id: OPERATION_ID,
            name: 'konstructor-deal-create',
            attemptsMade: 0,
            opts: { attempts: 8 },
            data: { domain: DOMAIN, requestKey: REQUEST_KEY },
            discard,
            ...extra,
        } as unknown as Job<DealCreateJobDto>,
    };
};

/** Упавшее задание, повторов у которого больше не будет. */
const finalJobOf = (extra: Record<string, unknown>): Job<DealCreateJobDto> =>
    createJobOf({ finishedOn: 1_000_000, ...extra }).job;

/** Тревоги в Telegram среди записей журнала. */
const alerts = (error: jest.SpyInstance): string[] =>
    (error.mock.calls as unknown[][])
        .filter(([, options]) =>
            Boolean((options as { telegram?: boolean })?.telegram),
        )
        .map(([text]) => String(text));

describe('DealSendProcessor', () => {
    let error: jest.SpyInstance;
    beforeEach(() => {
        error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    describe('последнее сохранение сделки', () => {
        it('задание — последнее сохранение: пишем', async () => {
            const { processor, bitrix, redis } = makeProcessor();
            redis.store.set(LATEST_KEY, OPERATION_ID);

            await expect(processor.handle(job())).resolves.toEqual({
                fields: 1,
                rows: 1,
            });
            expect(bitrix.deal.update).toHaveBeenCalled();
        });

        // повтор старого сохранения после паузы не должен перетереть новое
        it('есть более позднее сохранение — ничего не пишем', async () => {
            const { processor, bitrix, redis } = makeProcessor();
            redis.store.set(LATEST_KEY, 'другое-более-позднее-сохранение');

            await expect(processor.handle(job())).resolves.toEqual({
                fields: 0,
                rows: null,
                superseded: true,
            });
            expect(bitrix.deal.update).not.toHaveBeenCalled();
            expect(bitrix.productRow.set).not.toHaveBeenCalled();
        });

        it('сохранили ещё раз, пока писались поля — строки не трогаем', async () => {
            const { processor, bitrix, redis } = makeProcessor();
            redis.store.set(LATEST_KEY, OPERATION_ID);
            bitrix.deal.update.mockImplementation(() => {
                redis.store.set(LATEST_KEY, 'другое-более-позднее-сохранение');
                return Promise.resolve({ result: true });
            });

            await expect(processor.handle(job())).resolves.toEqual({
                fields: 1,
                rows: null,
                superseded: true,
            });
            expect(bitrix.productRow.set).not.toHaveBeenCalled();
        });

        it('отметки нет (задание из старой очереди) — пишем', async () => {
            const { processor, bitrix } = makeProcessor();

            await processor.handle(job());

            expect(bitrix.productRow.set).toHaveBeenCalled();
        });

        it('Redis недоступен — пишем: запись важнее порядка', async () => {
            const { processor, bitrix, redis } = makeProcessor();
            redis.client.get.mockRejectedValueOnce(new Error('Redis down'));

            await processor.handle(job());

            expect(bitrix.deal.update).toHaveBeenCalled();
        });
    });

    // причину отказа менеджер ждёт у экрана, а четвёртый повтор её не изменит
    describe('Битрикс отверг поля или строки', () => {
        it('обычное сохранение: третья попытка — последняя', async () => {
            const { processor, bitrix } = makeProcessor();
            bitrix.deal.update.mockRejectedValue(
                bitrixError(400, 'ERROR_CORE'),
            );
            const discard = jest.fn().mockResolvedValue(undefined);

            await expect(
                processor.handle(job({ attemptsMade: 1, discard })),
            ).rejects.toBeInstanceOf(DealWriteRejectedException);
            expect(discard).not.toHaveBeenCalled();

            await expect(
                processor.handle(job({ attemptsMade: 2, discard })),
            ).rejects.toBeInstanceOf(DealWriteRejectedException);
            expect(discard).toHaveBeenCalledTimes(1);
        });

        it('новая сделка: правило то же', async () => {
            const { processor, createJob } = makeProcessor();
            const reason = new DealWriteRejectedException('поля — ERROR_CORE');
            createJob.run.mockRejectedValue(reason);
            const second = createJobOf({ attemptsMade: 1 });
            const third = createJobOf({ attemptsMade: 2 });

            await expect(processor.handleCreate(second.job)).rejects.toBe(
                reason,
            );
            expect(second.discard).not.toHaveBeenCalled();

            await expect(processor.handleCreate(third.job)).rejects.toBe(
                reason,
            );
            expect(third.discard).toHaveBeenCalledTimes(1);
        });

        it('сбой временный — задание повторяет до последней попытки', async () => {
            const { processor, bitrix } = makeProcessor();
            bitrix.deal.update.mockRejectedValue(bitrixError(500, 'INTERNAL'));
            const discard = jest.fn().mockResolvedValue(undefined);

            await expect(
                processor.handle(job({ attemptsMade: 2, discard })),
            ).rejects.toThrow('INTERNAL');
            expect(discard).not.toHaveBeenCalled();
        });
    });

    describe('фоновое создание', () => {
        it('Битрикс отверг поля — повторов нет, тревога сразу', async () => {
            const { processor, createJob } = makeProcessor();
            const reason = new DealCreateRejectedException('нет прав');
            createJob.run.mockRejectedValue(reason);
            const { job: creation, discard } = createJobOf();

            await expect(processor.handleCreate(creation)).rejects.toBe(reason);
            expect(discard).toHaveBeenCalled();

            processor.onFailed(finalJobOf({ attemptsMade: 1 }), reason);
            expect(alerts(error)).toEqual([
                expect.stringContaining('НЕ СОЗДАНА (попыток 1) — нет прав'),
            ]);
        });

        it('у компании есть открытая сделка — повторов нет, тревоги тоже', async () => {
            const { processor, createJob } = makeProcessor();
            const reason = new OpenCompanyDealException(777);
            createJob.run.mockRejectedValue(reason);
            const { job: creation, discard } = createJobOf();

            await expect(processor.handleCreate(creation)).rejects.toBe(reason);
            expect(discard).toHaveBeenCalled();

            processor.onFailed(finalJobOf({ attemptsMade: 1 }), reason);
            expect(alerts(error)).toEqual([]);
        });

        it('сбой временный — повторы остаются, тревога после последнего', async () => {
            const { processor, createJob } = makeProcessor();
            const reason = new Error('Битрикс не ответил вовремя');
            createJob.run.mockRejectedValue(reason);
            const { job: creation, discard } = createJobOf();

            await expect(processor.handleCreate(creation)).rejects.toBe(reason);
            expect(discard).not.toHaveBeenCalled();

            processor.onFailed(createJobOf({ attemptsMade: 7 }).job, reason);
            expect(alerts(error)).toEqual([]);
            processor.onFailed(finalJobOf({ attemptsMade: 8 }), reason);
            expect(alerts(error)).toHaveLength(1);
        });

        // Bull снимает его сам: попытки ещё оставались, но повторов не будет
        it('задание дважды оборвал перезапуск — тревога есть', () => {
            const { processor } = makeProcessor();

            processor.onFailed(
                finalJobOf({ attemptsMade: 1 }),
                new Error('job stalled more than allowable limit'),
            );

            expect(alerts(error)).toEqual([
                expect.stringContaining('НЕ СОЗДАНА'),
            ]);
        });

        it('сделка создана, поля не легли — тревога называет её номер', () => {
            const { processor } = makeProcessor();

            processor.onFailed(
                finalJobOf({
                    attemptsMade: 8,
                    data: { domain: DOMAIN, dealId: 555 },
                }),
                new Error('строки — ACCESS_DENIED'),
            );

            expect(alerts(error)).toEqual([
                expect.stringMatching(/сделка 555.*НЕ ЗАПИСАНА/),
            ]);
        });
    });
});
