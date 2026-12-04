import { ConflictException } from '@nestjs/common';
import { Job } from 'bull';
import { AppCacheService } from '@lib/app-cache';
import { RedisService } from '@lib/core/redis/redis.service';
import { WsService } from '@/core/ws';
import { QueueConcurrencyService } from '@/modules/queue/concurrency/queue-concurrency.service';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';
import { EventFlowJobData } from '../dto/event-flow-job.dto';
import { EnumEventFlowStatus } from '../dto/response/event-flow-operation.dto';
import {
    EnumEventItemResultType,
    EnumWorkStatusCode,
} from '../types/report-types';
import {
    EVENT_REPORT_BITRIX_MESSAGE,
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
} from '../lib/event-report-bitrix.error';
import { EventFlowProcessor } from '../queue/event-flow.processor';
import { EventFlowDuplicateGuardService } from '../services/flow-guard/event-flow-duplicate-guard.service';
import { EventFlowStatusService } from '../services/status/event-flow-status.service';
import { EventReportUseCase } from '../use-cases/event-report.use-case';
import { EventReportTmcUseCase } from '../../event-report-tmc/use-cases/event-report-tmc.use-case';
import { FakeRedisClient } from './fake-redis.fixture';

/**
 * Повторная отправка после сбоя Битрикса — сквозь воркер, настоящие статус
 * операции и замок «по этому делу отчёт уже принят» (Redis и кэш — в памяти).
 *
 * garantservisvoronezh 04.12.2026: отчёт по задаче 828507 не записался, но
 * получил `done`, и через пять минут повтор отклонили «уже есть операция …
 * (done)». Упавший отчёт обязан освобождать дело сразу.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const KEY = `event-sales-flow:subject:${DOMAIN}:task:828507`;

const dto = {
    domain: DOMAIN,
    currentTask: { id: 828507 },
    report: {
        resultStatus: EnumEventItemResultType.RESULT,
        workStatus: { current: { code: EnumWorkStatusCode.inJob } },
        isNoCall: false,
    },
    plan: { isActive: true },
    context: { companyId: 77771 },
} as unknown as EventSalesFlowDto;

/** AppCache в памяти: статус операции живёт по ключу. */
const makeStatuses = () => {
    const store = new Map<string, unknown>();
    const appCache = {
        get: (ref: { key: string }) =>
            Promise.resolve(store.get(ref.key) ?? null),
        set: (opts: { key: string; data: unknown }) => {
            store.set(opts.key, opts.data);
            return Promise.resolve({});
        },
    };
    return new EventFlowStatusService(appCache as unknown as AppCacheService);
};

const makeJob = (operationId: string) =>
    ({
        id: operationId,
        timestamp: Date.now(),
        data: { operationId, domain: DOMAIN, dto } as EventFlowJobData,
        queue: { add: jest.fn() },
    }) as unknown as Job<EventFlowJobData>;

const setup = (execute: jest.Mock) => {
    const client = new FakeRedisClient();
    const statuses = makeStatuses();
    const guard = new EventFlowDuplicateGuardService(
        { getClient: () => client } as unknown as RedisService,
        statuses,
    );
    const processor = new EventFlowProcessor(
        { sendToClient: jest.fn() } as unknown as WsService,
        statuses,
        { execute } as unknown as EventReportUseCase,
        { execute: jest.fn() } as unknown as EventReportTmcUseCase,
        {
            acquire: () =>
                Promise.resolve({
                    acquired: true,
                    release: () => Promise.resolve(),
                }),
        } as unknown as QueueConcurrencyService,
        guard,
    );
    /** Как контроллер: занять дело, поставить операцию в очередь. */
    const accept = async (operationId: string): Promise<void> => {
        await guard.claim(dto, operationId);
        await statuses.setQueued(DOMAIN, operationId, new Date().toISOString());
    };
    return { client, statuses, processor, accept };
};

describe('Отчёт упал на записи — повторная отправка проходит', () => {
    it('Битрикс не принял пачку: failed с текстом для менеджера, дело свободно, повтор принят', async () => {
        const execute = jest
            .fn()
            .mockRejectedValue(
                new EventReportBitrixError(
                    EVENT_REPORT_BITRIX_STAGE.write,
                    new Error('Request failed with status code 500'),
                ),
            );
        const { client, statuses, processor, accept } = setup(execute);
        await accept('op-1');

        await expect(processor.handle(makeJob('op-1'))).rejects.toBeInstanceOf(
            EventReportBitrixError,
        );

        const operation = await statuses.get(DOMAIN, 'op-1');
        expect(operation?.status).toBe(EnumEventFlowStatus.FAILED);
        expect(operation?.error).toBe(EVENT_REPORT_BITRIX_MESSAGE.write);
        expect(client.values.has(KEY)).toBe(false);

        await expect(accept('op-2')).resolves.toBeUndefined();
        expect(client.values.get(KEY)).toBe('op-2');
    });

    it('для сравнения: отчёт выполнен — повтор в те же минуты отклоняется', async () => {
        const execute = jest.fn().mockResolvedValue({ success: true });
        const { processor, accept } = setup(execute);
        await accept('op-1');

        await processor.handle(makeJob('op-1'));

        await expect(accept('op-2')).rejects.toBeInstanceOf(ConflictException);
    });
});
