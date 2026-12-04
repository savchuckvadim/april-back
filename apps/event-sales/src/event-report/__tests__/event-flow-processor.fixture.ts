import { Job } from 'bull';
import { WsService } from '@/core/ws';
import { QueueConcurrencyService } from '@/modules/queue/concurrency/queue-concurrency.service';
import {
    EnumEventFlowStatus,
    EventFlowOperationDto,
    EventFlowStatusService,
    EventReportJournalStore,
} from '@lib/event-report-flow';
import { EventFlowJobData } from '../dto/event-flow-job.dto';
import { EventFlowProcessor } from '../queue/event-flow.processor';
import { EventFlowDuplicateGuardService } from '../services/flow-guard/event-flow-duplicate-guard.service';
import { EventReportUseCase } from '../use-cases/event-report.use-case';
import { EventReportTmcUseCase } from '../../event-report-tmc/use-cases/event-report-tmc.use-case';

/** Воркер отчёта на заглушках: статус, слот, замок дела, журнал, сокет. */
export const OPERATION_ID = 'op-1';
export const DOMAIN = 'a.bitrix24.ru';

export const makeOperation = (
    status: EnumEventFlowStatus,
): EventFlowOperationDto =>
    ({
        operationId: OPERATION_ID,
        status,
        queuedAt: '2026-11-23T13:54:18.000Z',
    }) as EventFlowOperationDto;

export const makeJob = (slotRetries?: number) => {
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

export const makeHarness = (over: {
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
    const journal = {
        markRunning: jest.fn().mockResolvedValue(undefined),
        markDone: jest.fn().mockResolvedValue(undefined),
        markFailed: jest.fn().mockResolvedValue(undefined),
    };

    const processor = new EventFlowProcessor(
        ws as unknown as WsService,
        status as unknown as EventFlowStatusService,
        { execute } as unknown as EventReportUseCase,
        { execute: jest.fn() } as unknown as EventReportTmcUseCase,
        { acquire } as unknown as QueueConcurrencyService,
        { settle } as unknown as EventFlowDuplicateGuardService,
        journal as unknown as EventReportJournalStore,
    );
    return {
        processor,
        acquire,
        release,
        execute,
        status,
        settle,
        ws,
        journal,
    };
};
