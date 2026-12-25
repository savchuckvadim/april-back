import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import { runAsManagerAction } from '@lib/core/call-context';
import { SalesHookRunnerService } from '../services/sales-hook-runner.service';
import {
    SalesHookEntitiesLock,
    SalesHookIdempotencyService,
} from '../services/sales-hook-idempotency.service';
import { SalesHookJobData } from '../contracts/sales-hook-job.type';
import {
    SALES_HOOK_BUSY_ERROR,
    SALES_HOOK_JOB_OPTIONS,
    SALES_HOOK_LOCK_RETRY_DELAY_MS,
    SALES_HOOK_MAX_LOCK_RETRIES,
} from '../constants/sales-hook.const';

/** Redis недоступен: снимать нечего. */
const NO_LOCK: SalesHookEntitiesLock = { release: () => Promise.resolve() };

/**
 * Джоб операции хука: одна сущность — одна операция одного хука за раз.
 *
 * Метод Битрикса занят — операция ждёт сброса до 10 минут. Менеджер за это
 * время может нажать кнопку ещё раз, а бизнес-процесс — прислать вебхук:
 * вторая операция не начинается рядом с первой, а возвращается в очередь и
 * выполняется после неё, уже видя её запись в Битриксе.
 */
@Injectable()
export class SalesHookJobHandler {
    private readonly logger = new Logger(SalesHookJobHandler.name);

    constructor(
        private readonly runner: SalesHookRunnerService,
        private readonly idempotency: SalesHookIdempotencyService,
    ) {}

    async handle(job: Job<SalesHookJobData>): Promise<void> {
        const lock = await this.lock(job.data);
        if (!lock) return this.requeue(job);
        try {
            const run = (): Promise<void> => this.runner.run(job.data);
            await (job.data.managerAction ? runAsManagerAction(run) : run());
        } finally {
            await lock.release();
        }
    }

    /** Замок сущностей; null — заняты. Redis лежит — работаем без замка. */
    private async lock(
        data: SalesHookJobData,
    ): Promise<SalesHookEntitiesLock | null> {
        try {
            return await this.idempotency.lockEntities(
                data.domain,
                data.hook,
                data.entityKeys ?? [],
            );
        } catch (error) {
            this.logger.warn(
                `sales-hook ${data.hook}/${data.operationId}: замок не проверен (${(error as Error).message}) — выполняем без него`,
            );
            return NO_LOCK;
        }
    }

    /**
     * Перекладка, а не ожидание в обработчике: он держал бы место воркера.
     * Без jobId — под прежним номером текущий джоб ещё активен.
     */
    private async requeue(job: Job<SalesHookJobData>): Promise<void> {
        const { hook, operationId } = job.data;
        const lockRetries = (job.data.lockRetries ?? 0) + 1;
        if (lockRetries > SALES_HOOK_MAX_LOCK_RETRIES) {
            this.logger.error(
                `sales-hook ${hook}/${operationId}: сущность не освободилась — операция не выполнена`,
            );
            await this.runner.reject(job.data, SALES_HOOK_BUSY_ERROR);
            return;
        }
        if (lockRetries === 1) {
            this.logger.log(
                `sales-hook ${hook}/${operationId}: по этой сущности идёт другая операция — ждём её`,
            );
        }
        await job.queue.add(
            job.name,
            { ...job.data, lockRetries },
            {
                ...SALES_HOOK_JOB_OPTIONS,
                delay: SALES_HOOK_LOCK_RETRY_DELAY_MS,
            },
        );
    }
}
