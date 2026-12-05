import { Logger } from '@nestjs/common';
import { Process, Processor } from '@nestjs/bull';
import { Job } from 'bull';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { OnecPaymentMatchService } from '../services/onec-payment-match.service';
import { OnecPaymentJob } from '../services/onec-payment.service';

/**
 * Воркер оплат из 1С: найти счёт и отметить оплату. Сбой сервис пишет в
 * строку операции и пробрасывает — очередь повторит задание
 * (`ONEC_PAYMENT_JOB_OPTIONS`).
 */
@Processor(QueueNames.ONEC_PAYMENTS)
export class OnecPaymentProcessor {
    private readonly logger = new Logger(OnecPaymentProcessor.name);

    constructor(private readonly matcher: OnecPaymentMatchService) {}

    @Process(JobNames.ONEC_PAYMENT_PROCESS)
    async handle(job: Job<OnecPaymentJob>): Promise<void> {
        const { operationId } = job.data;
        this.logger.log(
            `Оплата 1С: операция ${operationId}, попытка ${job.attemptsMade + 1}`,
        );
        await this.matcher.process(operationId);
    }
}
