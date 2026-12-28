import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { PBXService } from '@lib/pbx';
import { runAsInteractive } from '@lib/core/call-context';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { resolveQueueConcurrency } from '@lib/queue/concurrency/resolve-queue-concurrency';
import { DealCreateJobDto } from '../dto/deal-create-job.dto';
import { DealSendJobDto } from '../dto/deal-send-job.dto';
import { DealCreateRejectedException } from '../lib/deal-create-rejected.exception';
import {
    dealSendLatestKey,
    describeDealSendError,
} from '../lib/deal-send-job.options';
import { DealCreateJobService } from '../services/deal-create-job.service';
import { DealSendLatestService } from '../services/deal-send-latest.service';
import {
    DealSendWriteResult,
    DealSendWriterService,
} from '../services/deal-send-writer.service';

/**
 * Сколько сохранений писать одновременно. Запись — 1–2 лёгких вызова Bitrix;
 * один воркер означал бы, что портал, упёршийся в лимит Bitrix, держит
 * очередь всех остальных. Порядок по одной сделке держит проверка
 * «последнего сохранения» (DealSendLatestService).
 */
const DEAL_SEND_CONCURRENCY = resolveQueueConcurrency(
    'KONSTRUCTOR_DEAL_SEND_CONCURRENCY',
    5,
);

/**
 * Свои места у создания: оно ждёт Битрикс дольше записи и не должно занимать
 * её воркеры. Bull складывает места обоих видов заданий одной очереди.
 */
const DEAL_CREATE_CONCURRENCY = resolveQueueConcurrency(
    'KONSTRUCTOR_DEAL_CREATE_CONCURRENCY',
    5,
);

/**
 * Сколько очередь ждёт ответа Битрикса на создание. Запрос менеджера больше не
 * держит соединение, поэтому медленный портал успевает ответить сам, и искать
 * сделку по метке приходится реже.
 */
const DEAL_CREATE_BITRIX_TIMEOUT_MS = 90_000;

@Processor(QueueNames.KONSTRUCTOR_DEAL_SEND)
export class DealSendProcessor {
    private readonly logger = new Logger(DealSendProcessor.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly latest: DealSendLatestService,
        private readonly createJob: DealCreateJobService,
    ) {}

    /**
     * Результат (число полей и строк) Bull кладёт в job.returnvalue — его
     * отдаёт GET konstructor/deal-send/status/{operationId}.
     *
     * Класс вызова — интерактивный: менеджер ждёт записи, фронт опрашивает
     * статус ограниченное время, а фоновый класс у ограничителя Bitrix может
     * ждать минутами.
     */
    @Process({
        name: JobNames.KONSTRUCTOR_DEAL_SEND,
        concurrency: DEAL_SEND_CONCURRENCY,
    })
    async handle(job: Job<DealSendJobDto>): Promise<DealSendWriteResult> {
        this.logger.log(`${describeJob(job)} (${attemptOf(job)})`);
        const isSuperseded = await this.latest.isSuperseded(
            dealSendLatestKey(job.data),
            String(job.id),
        );
        if (isSuperseded) {
            this.logger.log(
                `${describeJob(job)} — пропущено, есть более позднее сохранение`,
            );
            return { fields: 0, rows: null, superseded: true };
        }
        try {
            return await runAsInteractive(
                JobNames.KONSTRUCTOR_DEAL_SEND,
                async () => {
                    const { bitrix } = await this.pbx.init(job.data.domain);
                    return await new DealSendWriterService(bitrix).write(
                        job.data,
                    );
                },
            );
        } catch (error) {
            this.logger.error(
                `${describeJob(job)} не записана (${attemptOf(job)}) — ${describeDealSendError(error)}`,
            );
            throw error;
        }
    }

    /** Новая сделка: создать без дубля, сохранить сборку, записать поля и строки. */
    @Process({
        name: JobNames.KONSTRUCTOR_DEAL_CREATE,
        concurrency: DEAL_CREATE_CONCURRENCY,
    })
    async handleCreate(
        job: Job<DealCreateJobDto>,
    ): Promise<DealSendWriteResult> {
        this.logger.log(`${describeJob(job)} (${attemptOf(job)})`);
        try {
            return await runAsInteractive(
                JobNames.KONSTRUCTOR_DEAL_CREATE,
                () => this.createJob.run(job),
                { requestTimeoutMs: DEAL_CREATE_BITRIX_TIMEOUT_MS },
            );
        } catch (error) {
            // Битрикс отверг поля: следующая попытка получит тот же отказ
            if (error instanceof DealCreateRejectedException) {
                await job.discard();
            }
            this.logger.error(
                `${describeJob(job)}: сбой (${attemptOf(job)}) — ${describeDealSendError(error)}`,
            );
            throw error;
        }
    }

    /**
     * Bull шлёт failed на каждую упавшую попытку (attemptsMade уже увеличен).
     * Тревога — один раз, когда повторов больше не будет: фронт к этому
     * моменту уже показал ошибку менеджеру.
     */
    @OnQueueFailed()
    onFailed(job: Job<DealSendJobDto | DealCreateJobDto>, error: Error): void {
        const attempts = job.opts.attempts ?? 1;
        const isFinal =
            job.attemptsMade >= attempts ||
            error instanceof DealCreateRejectedException;
        if (!isFinal) {
            return;
        }
        const outcome = job.data.dealId ? 'НЕ ЗАПИСАНА' : 'НЕ СОЗДАНА';
        this.logger.error(
            `${describeJob(job)} ${outcome} (попыток ${job.attemptsMade}) — ${error?.message ?? 'без текста'}`,
            { telegram: true },
        );
    }
}

/** «konstructor-deal-send: портал сделка 217301, operationId …» для логов. */
const describeJob = (job: Job<DealSendJobDto | DealCreateJobDto>): string =>
    `${job.name}: ${job.data.domain} сделка ${job.data.dealId ?? 'новая'}, operationId ${String(job.id)}`;

const attemptOf = (job: Job): string =>
    `попытка ${job.attemptsMade + 1}/${job.opts.attempts ?? 1}`;
