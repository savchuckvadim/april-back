import { Job } from 'bull';
import { Logger } from '@nestjs/common';
import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { InitDealResult, InitDealUseCase } from '../init-deal.use-case';
import { InitDealDto } from '../dto/init-deal.dto';
import { initDealRpaLink, parseInitDealDocumentId } from '../lib/init-deal-job';

/** Текст ошибки Bitrix (axios: response.data) или обычной ошибки. */
const describeError = (error: unknown): string => {
    const data = (error as { response?: { data?: unknown } })?.response?.data;
    if (data) return JSON.stringify(data);
    return error instanceof Error ? error.message : String(error);
};

const labelOf = (data: InitDealDto | undefined): string => {
    const domain = data?.auth?.domain ?? '?';
    const ref = parseInitDealDocumentId(data?.document_id);
    return ref
        ? `${domain}, заявка ${initDealRpaLink(domain, ref)}`
        : `${domain}, document_id ${JSON.stringify(data?.document_id)}`;
};

@Processor(QueueNames.SERVICE_DEALS)
export class InitDealProcessor {
    private readonly logger = new Logger(InitDealProcessor.name);

    constructor(private readonly useCase: InitDealUseCase) {}

    @Process(JobNames.SERVICE_DEAL_INIT)
    async handle(job: Job<InitDealDto>): Promise<InitDealResult> {
        const attempt = `попытка ${job.attemptsMade + 1}/${job.opts.attempts ?? 1}`;
        this.logger.log(
            `${JobNames.SERVICE_DEAL_INIT}: ${labelOf(job.data)} (${attempt})`,
        );
        try {
            return await this.useCase.execute(job.data);
        } catch (error) {
            this.logger.error(
                `${JobNames.SERVICE_DEAL_INIT}: ${labelOf(job.data)} — сбой (${attempt}): ${describeError(error)}`,
            );
            throw error;
        }
    }

    /**
     * Bull шлёт failed на каждую упавшую попытку и на джобы всей очереди
     * SERVICE_DEALS. Тревога — одна, когда повторов этой джобы больше не
     * будет: дальше заявку подберёт подстраховка (если включена) или люди.
     */
    @OnQueueFailed()
    onFailed(job: Job<InitDealDto>, error: Error): void {
        if (job.name !== String(JobNames.SERVICE_DEAL_INIT)) return;
        const attempts = job.opts.attempts ?? 1;
        if (job.attemptsMade < attempts) return;
        this.logger.error(
            `Сервисная сделка НЕ ЗАВЕДЕНА после ${attempts} попыток: ${labelOf(job.data)} — ${describeError(error)}. ` +
                'Повтор безопасен: созданная сделка не задвоится. Подстраховка перезапустит заявку, если включена; иначе запустите робота заявки ещё раз.',
            { telegram: true, domain: job.data?.auth?.domain },
        );
    }
}
