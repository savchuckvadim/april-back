import type { Job, Queue } from 'bull';
import type { RedisLockClient } from '@lib/core/redis/redis-lock';
import {
    GIVE_BACK_JOB_SCRIPT,
    RECLAIM_JOBS_SCRIPT,
} from '../../strict-queue-worker';

type Handler = (job: Job) => Promise<unknown>;

export const fakeJob = (id: string): Job => ({ id }) as unknown as Job;

/**
 * Очередь Bull для тестов владения: пауза, соединения и последний шаг перед
 * обработчиком — как у настоящей, но без Redis. Скрипты ключа владельца
 * выполняет переданный клиент (обычно `createInMemoryLockRedis`).
 */
export class FakeStrictQueue {
    /** Что и в каком порядке с очередью делали. */
    readonly calls: string[] = [];
    readonly handlers: Record<string, Handler> = {};
    /** Задачи, дошедшие до обработчика, и возвращённые в очередь. */
    readonly ran: string[] = [];
    readonly givenBack: string[] = [];
    readonly token = 'bull-token';
    readonly settings = { maxStalledCount: 1 };
    /** Задачи прежнего владельца, новые слева; locked — ещё выполняется. */
    active: { id: string; locked: boolean }[] = [];
    /** Возвращённые из active: крайняя справа выполнится первой. */
    readonly waiting: string[] = [];
    /** Ответ на RECLAIM_JOBS_SCRIPT. Сам Lua проверяет интеграционный тест. */
    readonly reclaim = jest.fn((): Promise<number[] | null> => {
        const locked = this.active.filter(job => job.locked).length;
        if (locked > 0) return Promise.resolve([locked, 0, 0]);
        const ids = this.active.splice(0).map(({ id }) => id);
        this.waiting.push(...ids);
        return Promise.resolve([0, ids.length, 0]);
    });
    readonly bclientInitialized = true;
    readonly bclient = { status: 'ready' };
    readonly client: {
        status: string;
        disconnect: jest.Mock;
        eval: jest.Mock;
    };
    paused = false;
    /** Текущая задача: пауза с ожиданием не кончится раньше неё. */
    activeJob: Promise<void> = Promise.resolve();

    constructor(
        readonly name: string,
        redis: RedisLockClient,
    ) {
        this.client = {
            status: 'ready',
            disconnect: jest.fn(),
            eval: jest.fn((script: string, keys: number, ...args: string[]) => {
                if (script === RECLAIM_JOBS_SCRIPT) return this.reclaim();
                if (script !== GIVE_BACK_JOB_SCRIPT) {
                    return redis.eval(script, keys, ...args);
                }
                this.givenBack.push(args[args.length - 1]);
                return Promise.resolve(1);
            }),
        };
    }

    asQueue(): Queue {
        return this as unknown as Queue;
    }

    process(name: string, handler: Handler): Promise<void> {
        this.calls.push('process');
        this.handlers[name] = handler;
        return Promise.resolve();
    }

    pause(isLocal?: boolean, doNotWaitActive?: boolean): Promise<void> {
        this.calls.push(`pause(${isLocal}, ${doNotWaitActive})`);
        this.paused = true;
        return doNotWaitActive ? Promise.resolve() : this.activeJob;
    }

    resume(isLocal?: boolean): Promise<void> {
        this.calls.push(`resume(${isLocal})`);
        this.paused = false;
        return Promise.resolve();
    }

    /** Что Bull взял заодно с ответом о текущей задаче. */
    prefetched: Job | null = null;

    processJob = async (job: Job | null | undefined): Promise<Job | null> => {
        if (job) this.ran.push(String(job.id));
        await this.activeJob;
        return this.prefetched;
    };

    toKey(type: string): string {
        return `bull:${this.name}:${type}`;
    }

    on(): this {
        return this;
    }

    onApplicationShutdown(): void {
        this.calls.push('close');
    }

    /** Bull взял задачу и передал её на выполнение; ответ — следующая. */
    take(id: string): Promise<Job | null> {
        return this.processJob(fakeJob(id));
    }
}
