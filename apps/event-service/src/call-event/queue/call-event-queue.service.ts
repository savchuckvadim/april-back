import { Injectable } from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { CallingEventDto } from '../dto/calling-event.dto';
import { CALL_EVENT_JOB_OPTIONS } from './call-event-job.options';

/**
 * Постановка отчёта менеджера в очередь. Контроллер отвечает сразу,
 * обработка идёт в воркере (см. {@link CallEventProcessor}).
 */
@Injectable()
export class CallEventQueueService {
    constructor(private readonly dispatcher: QueueDispatcherService) {}

    async enqueue(dto: CallingEventDto): Promise<void> {
        await this.dispatcher.dispatch(
            QueueNames.SERVICE_CALL_EVENT,
            JobNames.SERVICE_CALL_EVENT,
            dto,
            undefined,
            CALL_EVENT_JOB_OPTIONS,
        );
    }
}
