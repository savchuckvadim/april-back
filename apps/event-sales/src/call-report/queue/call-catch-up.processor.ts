import { Process, Processor } from '@nestjs/bull';
import { annotateCallContext, CallSource } from '@lib/core/call-context';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import type {
    CallCatchUpJobData,
    CallCatchUpState,
} from '@lib/call-lib/call-report/call-catch-up';
import { CallCatchUpUseCase } from '../use-cases/call-catch-up.use-case';

/**
 * Догон звонков за период: задание ставит админка
 * (`POST admin/call-report/catch-up`), здесь — скан с окном по датам
 * (подсчёт или запуск) и итог в Redis. Отдельный процессор той же очереди,
 * чтобы не раздувать процессор конвейера.
 */
@Processor(QueueNames.CALL_REPORT)
export class CallCatchUpProcessor {
    private readonly logger = new Logger(CallCatchUpProcessor.name);

    constructor(private readonly catchUp: CallCatchUpUseCase) {}

    @Process(JobNames.CALL_REPORT_CATCH_UP)
    @CallSource(
        `queue:${JobNames.CALL_REPORT_CATCH_UP}`,
        'Очередь: догон звонков за период',
    )
    async handle(job: Job<CallCatchUpJobData>): Promise<CallCatchUpState> {
        annotateCallContext({ domain: job.data.domain });
        this.logger.log(
            `CALL_REPORT_CATCH_UP: ${job.data.domain}, ${job.data.dateFrom}..${job.data.dateTo}, режим ${job.data.mode}`,
        );

        return this.catchUp.execute(job.data);
    }
}
