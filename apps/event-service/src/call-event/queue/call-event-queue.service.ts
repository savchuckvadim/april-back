import { Injectable } from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { CallingEventDto } from '../dto/calling-event.dto';
import { CALL_EVENT_JOB_OPTIONS } from './call-event-job.options';

/**
 * Номер задания из номера отправки: второе задание с тем же номером Bull не
 * ставит, пока помнит первое. Приставка отличает его от собственных номеров
 * очереди — они числовые.
 */
const reportJobId = (operationId?: string): string | undefined =>
    operationId && `report_${operationId}`;

/**
 * Постановка отчёта менеджера в очередь. Контроллер отвечает сразу,
 * обработка идёт в воркере (см. {@link CallEventProcessor}).
 */
@Injectable()
export class CallEventQueueService {
    constructor(private readonly dispatcher: QueueDispatcherService) {}

    async enqueue(dto: CallingEventDto): Promise<void> {
        const jobId = reportJobId(dto.operationId);
        if (jobId && (await this.resumeFailed(jobId))) return;

        await this.dispatcher.dispatch(
            QueueNames.SERVICE_CALL_EVENT,
            JobNames.SERVICE_CALL_EVENT,
            dto,
            jobId,
            CALL_EVENT_JOB_OPTIONS,
        );
    }

    /**
     * Попытки кончились, а менеджер отправил отчёт снова: новое задание с тем
     * же номером Bull молча отбросил бы. Прежнее продолжит с шага, на котором
     * остановилось, поэтому уже записанное не задвоится.
     */
    private async resumeFailed(jobId: string): Promise<boolean> {
        const job = await this.dispatcher.getJob(
            QueueNames.SERVICE_CALL_EVENT,
            jobId,
        );
        if (!job || !(await job.isFailed())) return false;

        await job.retry();
        return true;
    }
}
