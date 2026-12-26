import { Logger } from '@nestjs/common';
import {
    createInMemoryLockRedis,
    InMemoryLockRedis,
} from '@lib/core/redis/testing/in-memory-lock-redis';
import { StrictQueueLease } from '../strict-queue-lease';
import { StrictQueueWorker } from '../strict-queue-worker';
import { STRICT_QUEUE_TIMINGS } from '../strict-queues.const';
import { FakeStrictQueue } from './helpers/fake-strict-queue';

const T = STRICT_QUEUE_TIMINGS;
const KEY = 'strict-queue-owner:acts';
const OURS = 'node-1:1:ours';
const FOREIGN = 'node-2:1:foreign';

describe('StrictQueueTakeover: что осталось после прежнего владельца', () => {
    let redis: InMemoryLockRedis;
    let queue: FakeStrictQueue;
    let lease: StrictQueueLease;
    let logged: string[];

    const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
    const waitingNotes = () =>
        logged.filter(text => text.includes('ждём задачу прежнего владельца'));

    /** Ключ свободен: очередь наша сразу, но в active уже что-то лежит. */
    const start = async () => {
        await lease.prepare();
        await queue.process('job', () => Promise.resolve());
        queue.calls.length = 0;
        lease.start();
        await wait(0);
        expect(redis.valueOf(KEY)).toBe(OURS);
    };

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
        logged = [];
        jest.spyOn(Logger.prototype, 'log').mockImplementation(
            (text: unknown) => void logged.push(String(text)),
        );
        redis = createInMemoryLockRedis();
        queue = new FakeStrictQueue('acts', redis.client);
        lease = new StrictQueueLease(
            new StrictQueueWorker(queue.asQueue(), T.commandTimeoutMs),
            OURS,
            T,
        );
    });

    afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('задача прежнего владельца ещё идёт — очередь закрыта, ничего не тронуто; закончилась — всё возвращено по порядку', async () => {
        queue.active = [
            { id: '2', locked: false },
            { id: '1', locked: true },
        ];
        await start();
        await wait(3 * T.takeoverRetryMs);
        expect(queue.paused).toBe(true);
        expect(queue.active).toHaveLength(2);
        expect(queue.waiting).toEqual([]);
        expect(waitingNotes()).toHaveLength(1);

        queue.active[1].locked = false;
        await wait(T.takeoverRetryMs);
        // Bull берёт справа: сначала 1, потом 2.
        expect(queue.waiting).toEqual(['2', '1']);
        expect(queue.calls).toEqual(['resume(true)']);
    });

    it('ждёт сколько нужно и всё это время продлевает ключ', async () => {
        queue.active = [{ id: '1', locked: true }];
        await start();
        await wait(10 * T.ttlMs);

        expect(redis.valueOf(KEY)).toBe(OURS);
        expect(queue.calls).toEqual([]);
        expect(waitingNotes()).toHaveLength(1);
    });

    it('владение ушло, пока ждали, — очередь не открывается и задач больше не касается', async () => {
        queue.active = [{ id: '1', locked: true }];
        await start();
        redis.put(KEY, FOREIGN, 100 * T.ttlMs);
        await wait(T.renewEveryMs);
        queue.active[0].locked = false;
        queue.reclaim.mockClear();
        await wait(10 * T.ttlMs);

        expect(queue.reclaim).not.toHaveBeenCalled();
        expect(queue.active).toHaveLength(1);
        expect(queue.calls).not.toContain('resume(true)');
    });

    it.each([
        ['молчит', () => new Promise<null>(() => undefined)],
        ['отвечает ошибкой', () => Promise.reject(new Error('нет связи'))],
        ['говорит, что ключ уже не наш', () => Promise.resolve(null)],
    ])('Redis %s — очередь закрыта, попытка повторяется', async (_, answer) => {
        queue.active = [{ id: '1', locked: false }];
        queue.reclaim.mockImplementationOnce(answer);
        await start();
        expect(queue.paused).toBe(true);

        await wait(T.commandTimeoutMs + T.takeoverRetryMs);
        expect(queue.waiting).toEqual(['1']);
        expect(queue.calls).toEqual(['resume(true)']);
    });

    it('пока очередь не открыта, взятую задачу не выполняет, а возвращает', async () => {
        queue.active = [{ id: '1', locked: true }];
        await start();
        await queue.take('2');

        expect(queue.ran).toEqual([]);
        expect(queue.givenBack).toEqual(['2']);
    });

    it('процесс остановили, пока ждали, — ключ снят, очередь не открыта', async () => {
        queue.active = [{ id: '1', locked: true }];
        await start();
        await lease.stop();
        queue.active[0].locked = false;
        queue.reclaim.mockClear();
        await wait(10 * T.takeoverRetryMs);

        expect(redis.valueOf(KEY)).toBeNull();
        expect(queue.reclaim).not.toHaveBeenCalled();
        expect(queue.calls).not.toContain('resume(true)');
    });
});
