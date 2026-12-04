import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import {
    CALL_CLASS,
    CallContext,
    getCallContext,
} from '@lib/core/call-context';
import { WsService } from '@/core/ws';
import {
    EVENT_FLOW_BITRIX_TIMEOUT_MS,
    EVENT_FLOW_WS_EVENTS,
} from '../constants/event-flow.const';
import {
    EVENT_REPORT_BITRIX_MESSAGE,
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
} from '../lib/event-report-bitrix.error';
import { EVENT_FLOW_SETTLE } from '../services/flow-guard/event-flow-duplicate-guard.service';
import { QueueConcurrencyService } from '@/modules/queue/concurrency/queue-concurrency.service';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { EventFlowJobData } from '../dto/event-flow-job.dto';
import {
    EnumEventFlowStatus,
    EventFlowOperationDto,
} from '../dto/response/event-flow-operation.dto';
import { EventFlowProcessor } from '../queue/event-flow.processor';
import { EventFlowDuplicateGuardService } from '../services/flow-guard/event-flow-duplicate-guard.service';
import { EventFlowStatusService } from '../services/status/event-flow-status.service';
import { EventReportUseCase } from '../use-cases/event-report.use-case';
import { EventReportTmcUseCase } from '../../event-report-tmc/use-cases/event-report-tmc.use-case';

/**
 * Воркер отчёта и слот очереди.
 *
 * Главное здесь — ПОВТОРНАЯ ДОСТАВКА ПОСЛЕ ВЫКЛАДКИ. Перезапуск обрывает
 * отчёт посреди работы, Bull отдаёт тот же джоб заново, а лок клиента от
 * оборванной доставки ещё лежит в Redis. Воркер обязан назвать слоту id
 * операции — только по нему лок опознаётся как свой и забирается сразу.
 * Без этого отчёт перекладывался 7,5 минуты и падал с «очередь перегружена».
 */
const OPERATION_ID = 'op-1';
const DOMAIN = 'a.bitrix24.ru';

const makeOperation = (status: EnumEventFlowStatus): EventFlowOperationDto =>
    ({
        operationId: OPERATION_ID,
        status,
        queuedAt: '2026-11-23T13:54:18.000Z',
    }) as EventFlowOperationDto;

const makeJob = (slotRetries?: number) => {
    const add = jest.fn().mockResolvedValue(undefined);
    const data: EventFlowJobData = {
        operationId: OPERATION_ID,
        domain: DOMAIN,
        dto: {
            domain: DOMAIN,
            context: { companyId: 77771, dealId: 210439 },
        } as EventFlowJobData['dto'],
        slotRetries,
    };
    const job = {
        id: 1,
        timestamp: Date.now(),
        data,
        queue: { add },
    } as unknown as Job<EventFlowJobData>;
    return { job, add };
};

const makeHarness = (over: {
    status: EnumEventFlowStatus;
    acquired: boolean;
}) => {
    const release = jest.fn().mockResolvedValue(undefined);
    const acquire = jest.fn().mockResolvedValue({
        acquired: over.acquired,
        reason: over.acquired ? undefined : 'entity-busy',
        release,
    });
    const execute = jest.fn().mockResolvedValue({ ok: true });
    const operation = makeOperation(over.status);
    const status = {
        get: jest.fn().mockResolvedValue(operation),
        setRunning: jest.fn().mockResolvedValue(operation),
        setDone: jest.fn().mockResolvedValue(operation),
        setFailed: jest.fn().mockResolvedValue(operation),
    };
    const settle = jest.fn().mockResolvedValue(undefined);
    const ws = { sendToClient: jest.fn() };

    const processor = new EventFlowProcessor(
        ws as unknown as WsService,
        status as unknown as EventFlowStatusService,
        { execute } as unknown as EventReportUseCase,
        { execute: jest.fn() } as unknown as EventReportTmcUseCase,
        { acquire } as unknown as QueueConcurrencyService,
        { settle } as unknown as EventFlowDuplicateGuardService,
    );
    return { processor, acquire, release, execute, status, settle, ws };
};

describe('EventFlowProcessor — слот очереди', () => {
    it('называет слоту id операции и клиента', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: true,
        });

        await harness.processor.handle(makeJob().job);

        expect(harness.acquire).toHaveBeenCalledWith({
            queue: QueueNames.EVENT_SALES_FLOW,
            domain: DOMAIN,
            entityKey: 'company:77771',
            maxPerDomain: 2,
            ownerId: OPERATION_ID,
        });
    });

    it('отчёт идёт интерактивом со своим длинным таймаутом обращения к Битриксу', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: true,
        });
        let seen: CallContext | null = null;
        harness.execute.mockImplementation(() => {
            seen = { ...getCallContext() };
            return Promise.resolve({ ok: true });
        });

        await harness.processor.handle(makeJob().job);

        expect(seen).toEqual(
            expect.objectContaining({
                callClass: CALL_CLASS.interactive,
                requestTimeoutMs: EVENT_FLOW_BITRIX_TIMEOUT_MS,
            }),
        );
        expect(EVENT_FLOW_BITRIX_TIMEOUT_MS).toBe(90_000);
    });

    it('оборванный выкладкой отчёт (статус «выполняется») выполняется заново и отдаёт слот', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.RUNNING,
            acquired: true,
        });

        await harness.processor.handle(makeJob().job);

        expect(harness.acquire).toHaveBeenCalledWith(
            expect.objectContaining({ ownerId: OPERATION_ID }),
        );
        expect(harness.execute).toHaveBeenCalledTimes(1);
        expect(harness.status.setDone).toHaveBeenCalledTimes(1);
        expect(harness.release).toHaveBeenCalledTimes(1);
    });

    it('слот занят — отчёт перекладывается, а не выполняется', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: false,
        });
        const { job, add } = makeJob();

        await harness.processor.handle(job);

        expect(harness.execute).not.toHaveBeenCalled();
        expect(add).toHaveBeenCalledWith(
            JobNames.EVENT_SALES_FLOW,
            expect.objectContaining({
                operationId: OPERATION_ID,
                slotRetries: 1,
            }),
            expect.objectContaining({ delay: 3000 }),
        );
    });

    it('перекладки исчерпаны — отчёт помечается ошибкой, замок повтора снимается', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: false,
        });
        const { job, add } = makeJob(150);

        await harness.processor.handle(job);

        expect(add).not.toHaveBeenCalled();
        expect(harness.status.setFailed).toHaveBeenCalledTimes(1);
        expect(harness.settle).toHaveBeenCalledTimes(1);
        // Замок — до статуса, как и в провале самого отчёта.
        expect(harness.settle.mock.invocationCallOrder[0]).toBeLessThan(
            harness.status.setFailed.mock.invocationCallOrder[0],
        );
    });

    it('уже выполненная операция повторно не выполняется и слот не берёт', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.DONE,
            acquired: true,
        });

        await harness.processor.handle(makeJob().job);

        expect(harness.acquire).not.toHaveBeenCalled();
        expect(harness.execute).not.toHaveBeenCalled();
    });
});

/*
 * garantservisvoronezh 04.12.2026, задача 828507: Битрикс не принял
 * основную пачку, а операция стала `done`. Теперь use-case бросает —
 * воркер обязан пометить операцию ошибкой с понятным текстом и снять замок.
 */
describe('EventFlowProcessor — отчёт упал', () => {
    it('Битрикс не принял запись: failed с текстом для менеджера, событие ошибки, замок снят', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: true,
        });
        const error = new EventReportBitrixError(
            EVENT_REPORT_BITRIX_STAGE.write,
            new Error('Request failed with status code 500'),
        );
        harness.execute.mockRejectedValue(error);
        const { job } = makeJob();
        job.data.socketId = 'sock-1';

        await expect(harness.processor.handle(job)).rejects.toBe(error);

        expect(harness.status.setDone).not.toHaveBeenCalled();
        expect(harness.status.setFailed).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({ operationId: OPERATION_ID }),
            EVENT_REPORT_BITRIX_MESSAGE.write,
            expect.any(String),
        );
        expect(harness.ws.sendToClient).toHaveBeenCalledTimes(1);
        const [socketId, message] = harness.ws.sendToClient.mock.calls[0] as [
            string,
            { event: string; data: EventFlowOperationDto },
        ];
        expect(socketId).toBe('sock-1');
        expect(message.event).toBe(EVENT_FLOW_WS_EVENTS.ERROR);
        expect(message.data.operationId).toBe(OPERATION_ID);
        expect(harness.settle).toHaveBeenCalledWith(
            job.data.dto,
            OPERATION_ID,
            EVENT_FLOW_SETTLE.failed,
        );
        expect(harness.release).toHaveBeenCalledTimes(1);
    });

    it('прочая ошибка потока — текст операции как раньше', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: true,
        });
        harness.execute.mockRejectedValue(new Error('нет сущности'));

        await expect(harness.processor.handle(makeJob().job)).rejects.toThrow(
            'нет сущности',
        );

        expect(harness.status.setFailed).toHaveBeenCalledWith(
            DOMAIN,
            expect.anything(),
            'нет сущности',
            expect.any(String),
        );
    });

    /*
     * О провале фронт узнаёт из статуса. Сними воркер замок ПОСЛЕ `failed`,
     * «Повторить» в этом окне занял бы замок, который воркер следом удалит.
     */
    it('замок дела снимается раньше, чем операция помечается failed и уходит событие', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: true,
        });
        harness.execute.mockRejectedValue(new Error('сбой'));
        const { job } = makeJob();
        job.data.socketId = 'sock-1';

        await expect(harness.processor.handle(job)).rejects.toThrow('сбой');

        const settledAt = harness.settle.mock.invocationCallOrder[0];
        expect(settledAt).toBeLessThan(
            harness.status.setFailed.mock.invocationCallOrder[0],
        );
        expect(settledAt).toBeLessThan(
            harness.ws.sendToClient.mock.invocationCallOrder[0],
        );
    });

    it('замок не снялся (Redis) — операция всё равно failed, сбой в журнале', async () => {
        const harness = makeHarness({
            status: EnumEventFlowStatus.QUEUED,
            acquired: true,
        });
        const error = new Error('сбой');
        harness.execute.mockRejectedValue(error);
        harness.settle.mockRejectedValue(new Error('redis down'));
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);

        await expect(harness.processor.handle(makeJob().job)).rejects.toBe(
            error,
        );

        expect(harness.status.setFailed).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('замок дела не снят'),
        );
        expect(harness.release).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });
});
