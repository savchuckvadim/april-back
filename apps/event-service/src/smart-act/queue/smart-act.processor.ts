import { Process, Processor } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import {
    annotateCallContext,
    callEntity,
    CallSource,
} from '@lib/core/call-context';
import { JobNames, QueueNames } from '@lib/queue';
import {
    runScheduledJob,
    ScheduledJobData,
} from '../../cron-portals/scheduled-job';
import { ActNProductHandlerUseCase } from '../usecases/act-n-product-handler.use-case';
import { formatActsRefresh } from './acts-refresh-summary.util';

interface SmartActJobData extends ScheduledJobData {
    /** Нет номера — пересчитываются все сделки портала. */
    dealId?: number | null;
    /** Ставить ли задачи-предупреждения ответственным. */
    withTasks?: boolean;
}

/** Воркер актов: одна сделка по хуку или весь портал по расписанию. */
@Injectable()
@Processor(QueueNames.SERVICE_GENERATE_ACTS)
export class SmartActProcessor {
    private readonly logger = new Logger(SmartActProcessor.name);

    constructor(private readonly useCase: ActNProductHandlerUseCase) {}

    @Process(JobNames.SERVICE_GENERATE_ACTS)
    @CallSource(
        `queue:${JobNames.SERVICE_GENERATE_ACTS}`,
        'Очередь: акты сервисных сделок',
    )
    async handle({ data }: Job<SmartActJobData>): Promise<void> {
        const { domain } = data;
        const withTasks = Boolean(data.withTasks);
        const dealId = Number(data.dealId) || undefined;
        if (dealId) {
            annotateCallContext(() => ({
                domain,
                entity: callEntity('deal', dealId),
            }));
            await this.useCase.execute(domain, dealId, withTasks);
            return;
        }
        await runScheduledJob(
            { logger: this.logger, title: 'Пересчёт актов', domain },
            async () => {
                const result = await this.useCase.execute(
                    domain,
                    undefined,
                    withTasks,
                );
                this.logger.log(formatActsRefresh(domain, result), {
                    telegram: true,
                    domain,
                });
            },
        );
    }
}
