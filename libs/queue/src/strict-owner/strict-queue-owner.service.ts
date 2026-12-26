import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bull';
import {
    BeforeApplicationShutdown,
    FactoryProvider,
    OnApplicationBootstrap,
} from '@nestjs/common';
import type { Queue } from 'bull';
import { currentAppRole, queuesWorkInRole } from '@lib/core/bootstrap/app-role';
import { computeWsInstanceId } from '@lib/core/ws/ws-relay.config';
import { StrictQueueLease } from './strict-queue-lease';
import { StrictQueueWorker } from './strict-queue-worker';
import {
    isStrictQueueOwnerEnabled,
    STRICT_QUEUE_TIMINGS,
    STRICT_QUEUES,
} from './strict-queues.const';

/**
 * Строгие очереди приложения на схеме из нескольких серверов: каждую
 * разбирает один процесс (strict-queues.const.ts — какие и почему).
 *
 * Без флага STRICT_QUEUE_OWNER ничего не делает: ни паузы, ни обращений к
 * Redis, ни таймеров.
 */
export class StrictQueueOwnerService
    implements OnApplicationBootstrap, BeforeApplicationShutdown
{
    private constructor(private readonly leases: readonly StrictQueueLease[]) {}

    /**
     * Очереди закрываются здесь, пока Nest создаёт провайдеры: обработчики
     * `@nestjs/bull` подключает позже, в onModuleInit, поэтому окна, в
     * которое воркер успел бы взять задачу, нет.
     */
    static async create(
        queues: readonly Queue[],
    ): Promise<StrictQueueOwnerService> {
        if (!isStrictQueueOwnerEnabled()) {
            return new StrictQueueOwnerService([]);
        }
        const token = `${computeWsInstanceId()}:${randomUUID()}`;
        const timings = STRICT_QUEUE_TIMINGS;
        const leases = queues.map(
            queue =>
                new StrictQueueLease(
                    new StrictQueueWorker(queue, timings.commandTimeoutMs),
                    token,
                    timings,
                ),
        );
        await Promise.all(leases.map(lease => lease.prepare()));
        return new StrictQueueOwnerService(leases);
    }

    /** Обработчики подключены. В резерве очереди остаются закрытыми. */
    onApplicationBootstrap(): void {
        if (!this.leases.length || !queuesWorkInRole(currentAppRole())) return;
        this.leases.forEach(lease => lease.start());
    }

    /**
     * Раньше onApplicationShutdown: там `@nestjs/bull` закрывает соединения
     * очередей, и снять ключ было бы нечем.
     */
    async beforeApplicationShutdown(): Promise<void> {
        await Promise.all(this.leases.map(lease => lease.stop()));
    }
}

export const strictQueueOwnerProvider: FactoryProvider<StrictQueueOwnerService> =
    {
        provide: StrictQueueOwnerService,
        useFactory: (...queues: Queue[]) =>
            StrictQueueOwnerService.create(queues),
        inject: STRICT_QUEUES.map(name => getQueueToken(name)),
    };
