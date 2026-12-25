import { EventEmitter } from 'node:events';
import { type Gauge, register } from 'prom-client';
import {
    ObservedQueue,
    QueueJobMetricsService,
} from '../queue-job-metrics.service';
import { QUEUE_BACKLOG_TIMEOUT_MS, QUEUE_METRIC } from '../queue-metrics.const';

const QUEUED = 1_800_000_000_000;
const QUEUE = 'kpi-spec';

/** Очередь Bull без Redis: события и счётчики. */
class FakeQueue extends EventEmitter {
    readonly name = QUEUE;
    getJobCounts = jest.fn(() =>
        Promise.resolve({
            waiting: 3,
            active: 1,
            delayed: 2,
            completed: 9,
            failed: 0,
        }),
    );
}

const jobOf = (fields: Record<string, unknown> = {}) => ({
    name: 'report',
    data: {},
    opts: {},
    attemptsMade: 0,
    timestamp: QUEUED,
    processedOn: QUEUED + 4_000,
    finishedOn: null,
    ...fields,
});

const rowsOf = async (name: string, series = name) => {
    const { values } = await register.getSingleMetric(name)!.get();
    return values
        .filter(row => {
            const metricName = (row as { metricName?: string }).metricName;
            return metricName === undefined || metricName === series;
        })
        .map(({ labels, value }) => ({ ...labels, value }));
};

const sumsOf = (name: string) => rowsOf(name, `${name}_sum`);

describe('QueueJobMetricsService: метрики по событиям Bull', () => {
    let queue: FakeQueue;

    beforeEach(() => {
        Object.values(QUEUE_METRIC).forEach(name =>
            register.removeSingleMetric(name),
        );
        queue = new FakeQueue();
        new QueueJobMetricsService([
            queue as unknown as ObservedQueue,
        ]).onModuleInit();
    });

    afterEach(() => jest.useRealTimers());

    it('ожидание и счёт — раздельно, вид задачи — из data.kind', async () => {
        const job = jobOf({ data: { kind: 'nightly' } });
        queue.emit('active', job);
        expect(await rowsOf(QUEUE_METRIC.running)).toEqual([
            { queue: QUEUE, job: 'report', value: 1 },
        ]);
        queue.emit(
            'completed',
            Object.assign(job, { finishedOn: QUEUED + 10_000 }),
        );
        expect(await sumsOf(QUEUE_METRIC.wait)).toEqual([
            { queue: QUEUE, job: 'report', value: 4 },
        ]);
        expect(await sumsOf(QUEUE_METRIC.duration)).toEqual([
            {
                queue: QUEUE,
                job: 'report',
                kind: 'nightly',
                outcome: 'ok',
                value: 6,
            },
        ]);
        expect(await rowsOf(QUEUE_METRIC.running)).toEqual([
            { queue: QUEUE, job: 'report', value: 0 },
        ]);
    });

    it('попытка упала и уйдёт на повтор: failed, повтор ожидание не пишет', async () => {
        jest.useFakeTimers({ now: QUEUED + 7_000 });
        const job = jobOf();
        queue.emit('active', job);
        queue.emit('failed', Object.assign(job, { attemptsMade: 1 }));
        queue.emit(
            'active',
            jobOf({ attemptsMade: 1, processedOn: QUEUED + 60_000 }),
        );
        expect(await sumsOf(QUEUE_METRIC.duration)).toEqual([
            {
                queue: QUEUE,
                job: 'report',
                kind: 'none',
                outcome: 'failed',
                value: 3,
            },
        ]);
        expect(await sumsOf(QUEUE_METRIC.wait)).toEqual([
            { queue: QUEUE, job: 'report', value: 4 },
        ]);
    });

    it('failed без active (зависла сверх попыток) счётчик в минус не уводит', async () => {
        queue.emit('stalled', jobOf());
        queue.emit('failed', jobOf());
        expect(await rowsOf(QUEUE_METRIC.running)).toEqual([]);
        expect(await rowsOf(QUEUE_METRIC.duration)).toEqual([]);
        expect(await rowsOf(QUEUE_METRIC.stalled)).toEqual([
            { queue: QUEUE, value: 1 },
        ]);
    });

    it('глубина очереди — при чтении метрик', async () => {
        expect(await rowsOf(QUEUE_METRIC.backlog)).toEqual([
            { queue: QUEUE, state: 'waiting', value: 3 },
            { queue: QUEUE, state: 'active', value: 1 },
            { queue: QUEUE, state: 'delayed', value: 2 },
        ]);
    });

    it.each([
        ['упал', () => Promise.reject(new Error('нет связи'))],
        [
            'бросил сразу',
            () => {
                throw new Error('очередь закрыта');
            },
        ],
    ])('Redis %s — рядов глубины нет, метрики отдаются', async (_, fail) => {
        await rowsOf(QUEUE_METRIC.backlog);
        queue.getJobCounts.mockImplementation(fail as never);
        expect(await rowsOf(QUEUE_METRIC.backlog)).toEqual([]);
    });

    it('Redis молчит — чтение метрик ждёт не дольше секунды', async () => {
        jest.useFakeTimers();
        queue.getJobCounts.mockReturnValue(new Promise<never>(() => undefined));
        const rows = rowsOf(QUEUE_METRIC.backlog);
        await jest.advanceTimersByTimeAsync(QUEUE_BACKLOG_TIMEOUT_MS);
        expect(await rows).toEqual([]);
    });

    it('сбой записи метрики до очереди не доходит', () => {
        const running = register.getSingleMetric(QUEUE_METRIC.running);
        jest.spyOn(running as Gauge, 'inc').mockImplementation(() => {
            throw new Error('реестр сломан');
        });
        expect(() => queue.emit('active', jobOf())).not.toThrow();
        expect(() => queue.emit('active', null)).not.toThrow();
    });
});
