import {
    createInMemoryLockRedis,
    InMemoryLockRedis,
} from '@lib/core/redis/testing/in-memory-lock-redis';
import { StrictQueueLease } from '../strict-queue-lease';
import { StrictQueueWorker } from '../strict-queue-worker';
import { STRICT_QUEUE_TIMINGS } from '../strict-queues.const';
import { fakeJob, FakeStrictQueue } from './helpers/fake-strict-queue';

const T = STRICT_QUEUE_TIMINGS;
const KEY = 'strict-queue-owner:acts';
const OURS = 'node-1:1:ours';
const FOREIGN = 'node-2:1:foreign';
/** Повтор попытки со всей случайной добавкой. */
const ONE_RETRY = T.retryEveryMs + T.retryJitterMs;
/** Сколько после последнего продления владелец ещё берёт задачи. */
const LOCAL_LIFE = T.ttlMs - T.safetyMarginMs;

describe('StrictQueueLease', () => {
    let redis: InMemoryLockRedis;
    let queue: FakeStrictQueue;
    let lease: StrictQueueLease;

    const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
    const pauses = () => queue.calls.filter(call => call.startsWith('pause'));

    /** Очередь закрыта, обработчик подключён, попытки взять её начаты. */
    const start = async () => {
        await lease.prepare();
        await queue.process('job', () => Promise.resolve());
        queue.calls.length = 0;
        lease.start();
        await wait(0);
    };

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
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
    });

    describe('взять очередь', () => {
        it('ключ свободен — занимает его своим токеном и открывает очередь', async () => {
            await start();

            expect(redis.valueOf(KEY)).toBe(OURS);
            expect(queue.calls).toEqual(['resume(true)']);
        });

        it('ключ занят — очередь закрыта; владелец пропал — берёт за срок ключа и один повтор', async () => {
            redis.put(KEY, FOREIGN, T.ttlMs);
            await start();

            await wait(T.ttlMs - 1);
            expect(queue.paused).toBe(true);
            expect(queue.calls).toEqual([]);

            await wait(ONE_RETRY + 1);
            expect(redis.valueOf(KEY)).toBe(OURS);
            expect(queue.paused).toBe(false);
        });

        it('ответ на прошлую попытку потерялся — узнаёт свой ключ, а не ждёт его истечения', async () => {
            redis.put(KEY, OURS, T.ttlMs);
            await start();

            expect(queue.paused).toBe(false);
        });

        it('процесс без обработчика за очередь не борется', async () => {
            await lease.prepare();
            lease.start();
            await wait(10 * T.ttlMs);

            expect(queue.client.eval).not.toHaveBeenCalled();
            expect(queue.paused).toBe(true);
        });

        it('нет соединения воркера — очередь не занимает; закрытое насовсем открывает', async () => {
            queue.bclient.status = 'connecting';
            await start();
            await wait(ONE_RETRY);
            expect(queue.client.eval).not.toHaveBeenCalled();
            expect(pauses()).toEqual([]);

            queue.bclient.status = 'end';
            await wait(ONE_RETRY);
            expect(queue.client.eval).not.toHaveBeenCalled();
            expect(pauses().length).toBeGreaterThan(0);

            queue.bclient.status = 'ready';
            await wait(ONE_RETRY);
            expect(queue.paused).toBe(false);
        });
    });

    describe('держать очередь', () => {
        it('продлевает сутками, без предела в полчаса', async () => {
            await start();
            await wait(24 * 60 * 60_000);

            expect(redis.valueOf(KEY)).toBe(OURS);
            expect(pauses()).toEqual([]);
        });

        it('ключ уже не наш — закрывает очередь, не дожидаясь задачи, и берёт её снова, когда освободится', async () => {
            await start();
            queue.activeJob = new Promise(() => undefined);
            redis.put(KEY, FOREIGN, T.ttlMs);

            await wait(T.renewEveryMs);
            expect(pauses()).toEqual(['pause(true, undefined)']);
            expect(redis.valueOf(KEY)).toBe(FOREIGN);

            await wait(T.ttlMs + ONE_RETRY);
            expect(redis.valueOf(KEY)).toBe(OURS);
            expect(queue.paused).toBe(false);
        });

        it('Redis отвечает ошибкой — работает ровно до своего срока, не раньше и не позже', async () => {
            await start();
            redis.fail(true);

            await wait(LOCAL_LIFE - 1);
            expect(pauses()).toEqual([]);

            await wait(1);
            expect(pauses()).toEqual(['pause(true, undefined)']);
            // В Redis ключ ещё наш: другой сервер очередь не взял.
            expect(redis.valueOf(KEY)).toBe(OURS);
        });

        it('Redis молчит (связь оборвана без ответа) — тот же срок', async () => {
            await start();
            queue.client.eval.mockReturnValue(new Promise(() => undefined));

            await wait(LOCAL_LIFE - 1);
            expect(pauses()).toEqual([]);
            await wait(1);
            expect(queue.paused).toBe(true);
        });

        it('короткий сбой Redis владения не лишает', async () => {
            await start();
            redis.fail(true);
            await wait(T.renewEveryMs + 1);
            redis.fail(false);
            await wait(5 * T.ttlMs);

            expect(pauses()).toEqual([]);
            expect(redis.valueOf(KEY)).toBe(OURS);
        });

        it('Redis молчит долго — закрытая очередь поднимает соединения заново', async () => {
            await start();
            const answer = queue.client.eval.getMockImplementation();
            queue.client.eval.mockReturnValue(new Promise(() => undefined));
            await wait(LOCAL_LIFE);
            expect(queue.client.disconnect).not.toHaveBeenCalled();

            await wait(3 * (ONE_RETRY + T.commandTimeoutMs));
            expect(queue.client.disconnect).toHaveBeenCalledWith(true);
            expect(queue.calls).toContain('pause(true, true)');

            queue.client.eval.mockReset();
            queue.client.eval.mockImplementation(answer);
            await wait(ONE_RETRY + T.commandTimeoutMs);
            expect(queue.paused).toBe(false);
        });
    });

    describe('последняя проверка перед обработчиком', () => {
        it('во владении задача выполняется', async () => {
            await start();
            await queue.take('1');

            expect(queue.ran).toEqual(['1']);
            expect(queue.givenBack).toEqual([]);
        });

        it('владения нет — задача не выполняется, а возвращается в очередь', async () => {
            redis.put(KEY, FOREIGN, T.ttlMs);
            await start();
            await queue.take('1');

            expect(queue.ran).toEqual([]);
            expect(queue.givenBack).toEqual(['1']);
        });

        it('владение пропало посреди задачи — взятую заодно следующую возвращает сразу', async () => {
            await start();
            let finish: () => void = () => undefined;
            queue.activeJob = new Promise(resolve => (finish = resolve));
            queue.prefetched = fakeJob('2');
            const next = queue.take('1');
            redis.put(KEY, FOREIGN, T.ttlMs);
            await wait(T.renewEveryMs);

            finish();

            await expect(next).resolves.toBeNull();
            expect(queue.ran).toEqual(['1']);
            expect(queue.givenBack).toEqual(['2']);
        });

        it('задачу, придержанную с прошлого владения, после возврата очереди не выполняет', async () => {
            await start();
            queue.prefetched = fakeJob('held');
            const held = await queue.take('1');
            queue.prefetched = null;
            redis.put(KEY, FOREIGN, T.ttlMs);
            await wait(T.renewEveryMs + T.ttlMs + ONE_RETRY);
            expect(queue.paused).toBe(false);

            await queue.processJob(held);
            await queue.take('new');

            expect(queue.ran).toEqual(['1', 'new']);
            expect(queue.givenBack).toEqual(['held']);
        });

        it('перевод часов сервера владения не меняет', async () => {
            await start();
            jest.setSystemTime(Date.now() + 60 * 60_000);
            await queue.take('1');
            jest.setSystemTime(Date.now() - 2 * 60 * 60_000);
            await queue.take('2');

            expect(queue.ran).toEqual(['1', '2']);
        });
    });

    describe('остановка процесса', () => {
        it('задача закончилась — ключ снят сразу', async () => {
            await start();
            await lease.stop();

            expect(redis.valueOf(KEY)).toBeNull();
            expect(queue.paused).toBe(true);
        });

        it('чужой ключ не снимает', async () => {
            await start();
            redis.put(KEY, FOREIGN, T.ttlMs);
            await lease.stop();

            expect(redis.valueOf(KEY)).toBe(FOREIGN);
        });

        it('ждёт текущую задачу и только потом снимает ключ', async () => {
            await start();
            let finish: () => void = () => undefined;
            queue.activeJob = new Promise(resolve => (finish = resolve));

            const stopped = lease.stop();
            await wait(T.shutdownWaitMs - 1);
            expect(redis.valueOf(KEY)).toBe(OURS);

            finish();
            await stopped;
            expect(redis.valueOf(KEY)).toBeNull();
        });

        it('задача не уложилась в предел — ключ не снят и истекает сам', async () => {
            await start();
            queue.activeJob = new Promise(() => undefined);

            const stopped = lease.stop();
            await wait(T.shutdownWaitMs);
            await stopped;
            expect(redis.valueOf(KEY)).toBe(OURS);

            await wait(T.ttlMs);
            expect(redis.valueOf(KEY)).toBeNull();
        });

        it('после остановки новых попыток нет', async () => {
            await start();
            await lease.stop();
            queue.client.eval.mockClear();
            await wait(10 * T.ttlMs);

            expect(queue.client.eval).not.toHaveBeenCalled();
            expect(jest.getTimerCount()).toBe(0);
        });
    });
});
