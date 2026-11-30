import { Process, Processor } from '@nestjs/bull';
import { annotateCallContext, CallSource } from '@lib/core/call-context';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import type {
    CallRetranscribeJobData,
    CallRetranscribeState,
} from '@lib/call-lib/call-report/call-catch-up';
import { CallRetranscribeUseCase } from '../use-cases/call-retranscribe.use-case';

/**
 * Повторное распознавание звонков: задание ставит админка
 * (`POST admin/call-report/retranscribe`), здесь — постановка заданий
 * распознавания по строкам и итог в Redis. Отдельный процессор той же
 * очереди, чтобы не раздувать процессор конвейера.
 */
@Processor(QueueNames.CALL_REPORT)
export class CallRetranscribeProcessor {
    private readonly logger = new Logger(CallRetranscribeProcessor.name);

    constructor(private readonly retranscribe: CallRetranscribeUseCase) {}

    @Process(JobNames.CALL_REPORT_RETRANSCRIBE)
    @CallSource(
        `queue:${JobNames.CALL_REPORT_RETRANSCRIBE}`,
        'Очередь: повторное распознавание звонков',
    )
    async handle(
        job: Job<CallRetranscribeJobData>,
    ): Promise<CallRetranscribeState> {
        annotateCallContext({ domain: job.data.domain });
        this.logger.log(
            `CALL_REPORT_RETRANSCRIBE: ${job.data.domain}, строк ${job.data.transcriptionIds.length}`,
        );

        return this.retranscribe.execute(job.data);
    }
}
