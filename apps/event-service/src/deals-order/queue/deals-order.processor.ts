import { Process, Processor } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import { CallSource } from '@lib/core/call-context';
import { JobNames, QueueNames } from '@lib/queue';
import {
    runScheduledJob,
    ScheduledJobData,
} from '../../cron-portals/scheduled-job';
import { formatDealCheck } from '../lib/deal-check-summary.util';
import { SendDealsWarningsUseCase } from '../usecases/send-deals-warnings.use-case';

/** Воркер пятничной проверки: одно задание — один портал. */
@Injectable()
@Processor(QueueNames.SERVICE_DEALS_ORDER)
export class DealsOrderProcessor {
    private readonly logger = new Logger(DealsOrderProcessor.name);

    constructor(private readonly useCase: SendDealsWarningsUseCase) {}

    @Process(JobNames.SERVICE_DEALS_ORDER)
    @CallSource(
        `queue:${JobNames.SERVICE_DEALS_ORDER}`,
        'Очередь: проверка сервисных сделок',
    )
    async handle({ data }: Job<ScheduledJobData>): Promise<void> {
        const { domain } = data;
        await runScheduledJob(
            { logger: this.logger, title: 'Проверка сервисных сделок', domain },
            async () => {
                const result = await this.useCase.execute(domain);
                this.logger.log(formatDealCheck(domain, result), {
                    telegram: true,
                    domain,
                });
            },
        );
    }
}
