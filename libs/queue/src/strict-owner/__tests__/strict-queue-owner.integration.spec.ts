import { randomUUID } from 'node:crypto';
import Bull from 'bull';
import type { AdvancedSettings, Job, Queue } from 'bull';
import { StrictQueueLease } from '../strict-queue-lease';
import { StrictQueueWorker } from '../strict-queue-worker';
import {
    strictQueueOwnerKey,
    StrictQueueTimings,
} from '../strict-queues.const';
import { closeQueue, dropConnections } from './helpers/bull-connections';
import { isRedisReachable, TEST_REDIS } from './helpers/real-redis';

/** Те же правила, что на серверах, но сроки в секунду-две. */
const T: StrictQueueTimings = {
    ttlMs: 2_000,
    renewEveryMs: 400,
    safetyMarginMs: 400,
    retryEveryMs: 300,
    retryJitterMs: 50,
    commandTimeoutMs: 300,
    takeoverRetryMs: 100,
    shutdownWaitMs: 1_500,
};
const TAKEOVER_MS = T.ttlMs + T.retryEveryMs + T.retryJitterMs;
/** Запас на переподключение и сам Redis. */
const SLACK_MS = 700;
const JOB_MS = 40;
/** Блокировка задачи переживает смену владельца: новому есть чего ждать. */
const LOCK_MS = 4_000;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const until = async (check: () => boolean, timeoutMs: number) => {
    const deadline = Date.now() + timeoutMs;
    while (!check()) {
        if (Date.now() > deadline) throw new Error('не дождались');
        await sleep(20);
    }
};

const describeWithRedis = isRedisReachable() ? describe : describe.skip;

/** Два сервера — две настоящие очереди Bull с одним именем и общим Redis. */
describeWithRedis('строгая очередь на двух серверах (настоящий Redis)', () => {
    let name: string;
    let producer: Queue;
    let servers: Server[];
    /** Общий журнал: кто какую задачу начал, выполнил и сколько шло сразу. */
    let started: { server: string; job: string; at: number }[];
    let done: { server: string; job: string }[];
    let active: number;
    let maxActive: number;

    interface Server {
        id: string;
        queue: Queue;
        lease: StrictQueueLease;
        start(): void;
        /** Сервер исчез: ключ не продлевает и не снимает, задачу не доделает. */
        die(): void;
    }

    const connect = (settings?: AdvancedSettings) =>
        new Bull(name, { redis: TEST_REDIS, settings });

    const createServer = async (
        id: string,
        jobMs = JOB_MS,
        settings?: AdvancedSettings,
    ): Promise<Server> => {
        const queue = connect(settings);
        let dead = false;
        let running = 0;
        const lease = new StrictQueueLease(
            new StrictQueueWorker(queue, T.commandTimeoutMs),
            `${id}:${randomUUID()}`,
            T,
        );
        await lease.prepare();
        queue
            .process('job', async ({ data }: Job<{ n: string }>) => {
                started.push({ server: id, job: data.n, at: Date.now() });
                maxActive = Math.max(maxActive, ++active);
                running++;
                await sleep(jobMs);
                if (dead) return;
                running--;
                active--;
                done.push({ server: id, job: data.n });
            })
            .catch(() => undefined);
        const server: Server = {
            id,
            queue,
            lease,
            start: () => lease.start(),
            die: () => {
                dead = true;
                active -= running;
                dropConnections(queue);
            },
        };
        servers.push(server);
        return server;
    };

    const add = async (from: number, to: number) => {
        for (let n = from; n <= to; n++) {
            await producer.add('job', { n: String(n) });
        }
    };

    const numbers = (from: number, to: number) =>
        Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

    beforeEach(() => {
        name = `strict-it-${randomUUID()}`;
        producer = connect();
        servers = [];
        started = [];
        done = [];
        active = 0;
        maxActive = 0;
    });

    afterEach(async () => {
        await Promise.all(
            servers.map(async ({ lease, queue }) => {
                await lease.stop();
                await closeQueue(queue);
            }),
        );
        await producer.client.del(strictQueueOwnerKey(name));
        const keys = await producer.client.keys(`bull:${name}:*`);
        if (keys.length) await producer.client.del(...keys);
        await closeQueue(producer);
    });

    it('задачи, ждавшие на старте, сервер без владения не берёт', async () => {
        await add(1, 3);
        const key = strictQueueOwnerKey(name);
        await producer.client.set(key, 'other', 'PX', 60_000);
        const server = await createServer('A');
        server.start();

        await sleep(1_000);
        expect(done).toEqual([]);
        expect(await producer.getWaitingCount()).toBe(3);

        await producer.client.del(key);
        await until(() => done.length === 3, T.retryEveryMs * 2 + SLACK_MS);
    });

    it('разбирает один сервер, по одной и по порядку', async () => {
        await add(1, 8);
        const a = await createServer('A');
        const b = await createServer('B');
        a.start();
        b.start();
        await until(() => done.length > 0, 2_000);
        await add(9, 16);
        await until(() => done.length === 16, 5_000);

        expect(maxActive).toBe(1);
        expect(done.map(({ job }) => job)).toEqual(numbers(1, 16));
        expect(new Set(done.map(({ server }) => server)).size).toBe(1);
    });

    it('владелец умер — очередь берёт другой за срок ключа и один повтор', async () => {
        const a = await createServer('A');
        a.start();
        await add(1, 1);
        await until(() => done.length === 1, 2_000);
        const b = await createServer('B');
        b.start();
        // Пусть A уже ждёт следующую задачу: первую из новых Redis отдаст ему.
        await sleep(200);

        a.die();
        const diedAt = Date.now();
        await add(2, 4);
        await until(() => done.length === 4, TAKEOVER_MS + SLACK_MS);

        // Раньше срока ключа — значит, ключ не защищал.
        expect(Date.now() - diedAt).toBeGreaterThan(
            T.ttlMs - T.renewEveryMs - T.commandTimeoutMs,
        );
        expect(done.map(({ job }) => job)).toEqual(numbers(1, 4));
        expect(done.slice(1).map(({ server }) => server)).toEqual(
            Array(3).fill('B'),
        );
        expect(maxActive).toBe(1);
    });

    it('владелец умер посреди задачи — новый ждёт её блокировку, выполняет её первой, остальные по порядку', async () => {
        const settings = { lockDuration: LOCK_MS };
        const a = await createServer('A', 1_000, settings);
        a.start();
        await add(1, 1);
        await until(() => started.length === 1, 2_000);
        const b = await createServer('B', JOB_MS, settings);
        b.start();
        await add(2, 4);

        a.die();
        const diedAt = Date.now();
        await until(() => done.length === 4, LOCK_MS + SLACK_MS);

        expect(started.map(({ server, job }) => server + job)).toEqual([
            'A1',
            'B1',
            'B2',
            'B3',
            'B4',
        ]);
        // Ключ владельца B получил раньше — ждал именно блокировку задачи.
        expect(started[1].at - diedAt).toBeGreaterThan(TAKEOVER_MS);
        expect(maxActive).toBe(1);
    }, 15_000);

    it('задачи, отданные мёртвому серверу, возвращаются первыми и в прежнем порядке', async () => {
        await add(1, 4);
        // Так выглядит очередь, когда Redis отдал задачу, а ответ получить некому.
        const [wait, taken] = ['wait', 'active'].map(k => producer.toKey(k));
        await producer.client.rpoplpush(wait, taken);
        await producer.client.rpoplpush(wait, taken);

        const server = await createServer('A');
        server.start();
        await until(() => done.length === 4, T.retryEveryMs * 2 + SLACK_MS);

        expect(done.map(({ job }) => job)).toEqual(numbers(1, 4));
    });

    it('задачу, которая уже прерывалась, второй раз не запускает — её отметит упавшей Bull', async () => {
        const interrupted = await producer.add('job', { n: '1' });
        await add(2, 2);
        await producer.client.hset(
            producer.toKey(String(interrupted.id)),
            'stalledCounter',
            1,
        );
        await producer.client.rpoplpush(
            producer.toKey('wait'),
            producer.toKey('active'),
        );

        const server = await createServer('A', JOB_MS, {
            stalledInterval: 500,
        });
        server.start();
        await until(() => done.length === 1, T.retryEveryMs * 2 + SLACK_MS);
        await sleep(1_500);

        expect(done.map(({ job }) => job)).toEqual(['2']);
        expect(await producer.getFailedCount()).toBe(1);
    });

    it('обычная остановка отдаёт очередь сразу, не дожидаясь срока ключа', async () => {
        const a = await createServer('A');
        a.start();
        await add(1, 1);
        await until(() => done.length === 1, 2_000);
        const b = await createServer('B');
        b.start();

        await a.lease.stop();
        await add(2, 3);
        await until(() => done.length === 3, T.retryEveryMs * 2 + SLACK_MS);

        expect(done.slice(1).map(({ server }) => server)).toEqual(['B', 'B']);
    });

    it('задача, взятая без владения, возвращается первой и выполняется один раз', async () => {
        const a = await createServer('A');
        const b = await createServer('B');
        // Окно, которое пауза Bull не закрывает: воркер берёт без владения.
        await b.queue.resume(true);
        await add(1, 1);
        await sleep(500);
        expect(done).toEqual([]);

        await b.queue.pause(true, true);
        await add(2, 3);
        a.start();
        await until(() => done.length === 3, 3_000);
        await sleep(300);

        expect(done).toEqual(numbers(1, 3).map(job => ({ server: 'A', job })));
    });
});
