import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bull';
import type { Gauge } from 'prom-client';
import { withRedisTimeout } from '@lib/core/redis/redis-timeout';
import { JOB_OUTCOME, JobOutcome } from '@lib/metrics/jobs/job-metrics.const';
import {
    jobRunSeconds,
    jobWaitSeconds,
} from '@lib/metrics/jobs/job-timing.util';
import { BoundedLabel } from '@lib/metrics/labels/bounded-label';
import {
    getOrCreateCounter,
    getOrCreateGauge,
    getOrCreateHistogram,
    quietly,
} from '@lib/metrics/registry/metric-registry.util';
import {
    OBSERVED_QUEUES,
    QUEUE_BACKLOG_STATES,
    QUEUE_BACKLOG_TIMEOUT_MS,
    QUEUE_DURATION_BUCKETS,
    QUEUE_JOB_KIND_NONE,
    QUEUE_JOB_KINDS_MAX,
    QUEUE_JOB_NAMES_MAX,
    QUEUE_METRIC,
    QUEUE_WAIT_BUCKETS,
} from './queue-metrics.const';

/** Что сервису нужно от очереди Bull (в тестах — подмена). */
export type ObservedQueue = Pick<Queue, 'name' | 'on' | 'getJobCounts'>;

/**
 * Метрики очередей по событиям самого Bull — обработчики не меняются.
 * События локальные: каждый процесс считает только свои задачи. Запись
 * исключений не бросает: сбой метрики не должен задеть задачу.
 */
@Injectable()
export class QueueJobMetricsService implements OnModuleInit {
    private readonly names = new BoundedLabel(QUEUE_JOB_NAMES_MAX);
    private readonly kinds = new BoundedLabel(QUEUE_JOB_KINDS_MAX);
    /**
     * Задачи «в работе». `failed` приходит и без `active` (зависшая сверх
     * попыток), поэтому счётчик убавляют только виденные здесь.
     */
    private readonly running = new WeakSet<Job>();

    private readonly duration = getOrCreateHistogram({
        name: QUEUE_METRIC.duration,
        help: 'Сколько шла попытка задачи очереди, секунды (без ожидания)',
        labelNames: ['queue', 'job', 'kind', 'outcome'],
        buckets: QUEUE_DURATION_BUCKETS,
    });
    private readonly wait = getOrCreateHistogram({
        name: QUEUE_METRIC.wait,
        help: 'Сколько задача ждала воркера, секунды (первая попытка)',
        labelNames: ['queue', 'job'],
        buckets: QUEUE_WAIT_BUCKETS,
    });
    private readonly runningNow = getOrCreateGauge({
        name: QUEUE_METRIC.running,
        help: 'Сколько задач очереди считается прямо сейчас в этом процессе',
        labelNames: ['queue', 'job'],
    });
    private readonly stalled = getOrCreateCounter({
        name: QUEUE_METRIC.stalled,
        help: 'Задачи, которые воркер бросил (перезапуск, зависание)',
        labelNames: ['queue'],
    });

    constructor(
        @Inject(OBSERVED_QUEUES)
        private readonly queues: readonly ObservedQueue[],
    ) {}

    onModuleInit(): void {
        this.queues.forEach(queue => this.observe(queue));
        const queues = this.queues;
        getOrCreateGauge({
            name: QUEUE_METRIC.backlog,
            help: 'Сколько задач в очереди: ждут, считаются, отложены',
            labelNames: ['queue', 'state'],
            // Спрашивается при каждом чтении /api/metrics.
            async collect() {
                await Promise.all(
                    queues.map(queue => readBacklog(queue, this)),
                );
            },
        });
    }

    private observe(queue: ObservedQueue): void {
        queue.on('active', job => quietly(() => this.started(queue.name, job)));
        queue.on('completed', job =>
            quietly(() => this.finished(queue.name, job, JOB_OUTCOME.ok)),
        );
        queue.on('failed', job =>
            quietly(() => this.finished(queue.name, job, JOB_OUTCOME.failed)),
        );
        queue.on('stalled', () =>
            quietly(() => this.stalled.inc({ queue: queue.name })),
        );
    }

    private started(queue: string, job: Job): void {
        const labels = { queue, job: this.names.admit(job.name) };
        this.running.add(job);
        this.runningNow.inc(labels);
        const seconds = jobWaitSeconds(job);
        if (seconds !== null) this.wait.observe(labels, seconds);
    }

    private finished(queue: string, job: Job, outcome: JobOutcome): void {
        if (!this.running.delete(job)) return;
        const labels = { queue, job: this.names.admit(job.name) };
        this.runningNow.dec(labels);
        const seconds = jobRunSeconds(job);
        if (seconds === null) return;
        this.duration.observe(
            { ...labels, kind: this.kindOf(job.data), outcome },
            seconds,
        );
    }

    /** Вид работы внутри одного имени задачи: ночь, дочитка, сверка… */
    private kindOf(data: unknown): string {
        const kind = (data as { kind?: unknown } | null | undefined)?.kind;
        return typeof kind === 'string'
            ? this.kinds.admit(kind)
            : QUEUE_JOB_KIND_NONE;
    }
}

/**
 * Глубина очереди из Redis. Redis молчит или упал — ряда нет: старое число
 * на графике выглядело бы как живое, а ждать дольше секунды нельзя — вместе
 * с этой метрикой не отдались бы и все остальные.
 */
async function readBacklog(
    queue: ObservedQueue,
    gauge: Gauge<'queue' | 'state'>,
): Promise<void> {
    const counts = await withRedisTimeout(
        // Через then: закрытая очередь бросает сразу, а не отказом промиса.
        Promise.resolve().then(() => queue.getJobCounts()),
        QUEUE_BACKLOG_TIMEOUT_MS,
        null,
    );
    for (const state of QUEUE_BACKLOG_STATES) {
        const labels = { queue: queue.name, state };
        if (counts) gauge.set(labels, counts[state]);
        else gauge.remove(labels);
    }
}
