import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { JobNames, QueueNames } from '@lib/queue';
import { SignalReportStore } from '../services/signal-report.store';
import { ProcessServiceSignalsUseCase } from '../use-cases/process-service-signals.use-case';

export interface ServiceSignalsJobData {
    domain: string;
}

/** Сбой запуска повторяется каждые 10 минут — в Telegram он идёт раз в час. */
const FAILURE_REPORT_TTL_SEC = 60 * 60;

/** Воркер сервисных сигналов: одно задание — один портал, по очереди. */
@Processor(QueueNames.SERVICE_SIGNALS)
export class ServiceSignalsProcessor {
    private readonly logger = new Logger(ServiceSignalsProcessor.name);

    constructor(
        private readonly useCase: ProcessServiceSignalsUseCase,
        private readonly reports: SignalReportStore,
    ) {}

    @Process(JobNames.SERVICE_SIGNALS_RUN)
    async handleRun(job: Job<ServiceSignalsJobData>): Promise<void> {
        const { domain } = job.data;
        try {
            await this.useCase.execute(domain);
        } catch (error) {
            this.logger.error(
                `Сервисные сигналы ${domain}: запуск не удался, повторим через 10 минут — ${(error as Error).message}`,
                {
                    telegram: await this.reports.isFirst(
                        domain,
                        'run-failed',
                        FAILURE_REPORT_TTL_SEC,
                    ),
                    domain,
                },
            );
            throw error;
        }
    }
}
