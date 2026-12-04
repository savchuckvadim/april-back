import { Injectable, Logger } from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { EventFlowOperationDto } from '../status/event-flow-operation.dto';
import { EventFlowStatusService } from '../status/event-flow-status.service';
import { EventFlowSubject } from '../subject-lock/event-flow-subject';
import { EVENT_FLOW_SETTLE } from '../subject-lock/event-flow-subject-lock.const';
import { EventFlowSubjectLockService } from '../subject-lock/event-flow-subject-lock.service';
import { EventReportJournalStore } from '../journal/event-report-journal.store';
import {
    EventReportJournalDraft,
    EventReportJournalRetry,
} from '../journal/event-report-journal.types';
import {
    EventFlowJobPayload,
    EventFlowPreviousFailure,
    eventFlowJobId,
} from './event-flow-job';

export interface EventFlowEnqueueRequest<TDto> {
    domain: string;
    operationId: string;
    dto: TDto;
    socketId?: string;
    /** Предмет замка дела; null — отчёт дело не занимает. */
    subject: EventFlowSubject | null;
    /** Прошлая попытка упала — повтор тем же operationId; null — первая. */
    previousFailure: EventFlowPreviousFailure | null;
    /** Запись журнала: для первой отправки — новая, для повтора — та же. */
    journal: EventReportJournalDraft;
    /** Кто повторил; null — первая отправка. */
    retry: EventReportJournalRetry | null;
}

/**
 * Постановка отчёта «Звонков» в очередь — одна для приёма отчёта
 * (event-sales, в том числе «Повторить» во фрейме) и «Повторить» в админке:
 * занять дело (занято другим отчётом — 409), статус `queued`, журнал,
 * джоб воркеру event-sales. Не встал в очередь — дело освобождается.
 *
 * Проверку «операция уже принята / выполняется» делает вызывающий: у
 * фрейма и админки разные источники (статус живёт час, журнал — 3 дня).
 */
@Injectable()
export class EventFlowEnqueueService {
    private readonly logger = new Logger(EventFlowEnqueueService.name);

    constructor(
        private readonly queue: QueueDispatcherService,
        private readonly status: EventFlowStatusService,
        private readonly lock: EventFlowSubjectLockService,
        private readonly journal: EventReportJournalStore,
    ) {}

    async enqueue<TDto>(
        request: EventFlowEnqueueRequest<TDto>,
    ): Promise<EventFlowOperationDto> {
        const { domain, operationId, subject } = request;
        // Второй отчёт по тому же делу, пока первый в очереди или только
        // что выполнен, — 409 с понятным текстом вместо дублей в KPI.
        await this.lock.claim(domain, subject, operationId);
        try {
            const queuedAt = new Date().toISOString();
            const operation = await this.status.setQueued(
                domain,
                operationId,
                queuedAt,
            );
            // Журнал — до джоба: воркер пишет в ту же запись свой итог.
            await this.journal.recordQueued(
                request.journal,
                queuedAt,
                request.retry,
            );
            const job: EventFlowJobPayload<TDto> = {
                operationId,
                domain,
                socketId: request.socketId,
                dto: request.dto,
            };
            await this.queue.dispatch(
                QueueNames.EVENT_SALES_FLOW,
                JobNames.EVENT_SALES_FLOW,
                job,
                eventFlowJobId(operationId, request.previousFailure),
                { removeOnComplete: true, removeOnFail: true },
            );
            return operation;
        } catch (error) {
            // Отчёт не встал в очередь — дело свободно для повторной отправки.
            this.logger.warn(
                `отчёт ${operationId} (${domain}) не поставлен в очередь: ${String(error)}`,
            );
            await this.lock.settle(
                domain,
                subject,
                operationId,
                EVENT_FLOW_SETTLE.failed,
            );
            throw error;
        }
    }
}
