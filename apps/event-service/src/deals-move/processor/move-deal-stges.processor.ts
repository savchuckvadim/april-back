import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { CallSource } from '@lib/core/call-context';
import { JobNames, QueueNames } from '@lib/queue';
import {
    runScheduledJob,
    ScheduledJobData,
} from '../../cron-portals/scheduled-job';
import { MoveDealStagesService } from '../services/move-deal-stages';

/** Воркер переноса сделок по стадиям: одно задание — один портал. */
@Processor(QueueNames.SERVICE_DEALS_SCHEDULE)
export class EventServiceMoveDealStagesProcessor {
    private readonly logger = new Logger(
        EventServiceMoveDealStagesProcessor.name,
    );

    constructor(
        private readonly moveDealStagesService: MoveDealStagesService,
    ) {}

    @Process(JobNames.SERVICE_DEAL_MOVE_STAGES)
    @CallSource(
        `queue:${JobNames.SERVICE_DEAL_MOVE_STAGES}`,
        'Очередь: перенос сервисных сделок по стадиям',
    )
    async handle({ data }: Job<ScheduledJobData>): Promise<void> {
        const { domain } = data;
        await runScheduledJob(
            { logger: this.logger, title: 'Перенос сделок по стадиям', domain },
            () => this.moveDealStagesService.moveDealStages(domain),
        );
    }
}
