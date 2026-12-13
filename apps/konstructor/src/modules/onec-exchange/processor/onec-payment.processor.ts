import { Logger } from '@nestjs/common';
import { Process, Processor } from '@nestjs/bull';
import { Job } from 'bull';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { OnecPaymentMatchService } from '../services/onec-payment-match.service';
import {
    ONEC_PAYMENT_JOB_OPTIONS,
    OnecPaymentJob,
} from '../services/onec-payment.service';
import { onecTelegram } from '../lib/onec-trace';

/**
 * Воркер оплат из 1С: найти счёт и отметить оплату. Сбой сервис пишет в
 * строку операции и пробрасывает — очередь повторит задание
 * (`ONEC_PAYMENT_JOB_OPTIONS`). Начало попытки и окончательный сбой — в
 * журнал обмена (Telegram).
 */
@Processor(QueueNames.ONEC_PAYMENTS)
export class OnecPaymentProcessor {
    private readonly logger = new Logger('1С: обмен');

    constructor(private readonly matcher: OnecPaymentMatchService) {}

    @Process(JobNames.ONEC_PAYMENT_PROCESS)
    async handle(job: Job<OnecPaymentJob>): Promise<void> {
        const { operationId, domain = null } = job.data;
        const attempt = job.attemptsMade + 1;
        const attempts = job.opts.attempts ?? ONEC_PAYMENT_JOB_OPTIONS.attempts;
        this.logger.log(
            `${domain ?? '?'}: оплата 1С, операция ${operationId} — обработка в очереди, попытка ${attempt} из ${attempts}`,
            onecTelegram(domain),
        );
        try {
            await this.matcher.process(operationId, domain);
        } catch (error) {
            if (attempt >= attempts) {
                this.logger.error(
                    `${domain ?? '?'}: оплата 1С, операция ${operationId} — попытки кончились (${attempts}), state failed. 1С может прислать ту же оплату ещё раз: операция встанет в очередь заново`,
                    onecTelegram(domain),
                );
            }
            throw error;
        }
    }
}
