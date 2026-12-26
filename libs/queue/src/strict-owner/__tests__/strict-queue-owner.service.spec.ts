import 'reflect-metadata';
import { getQueueToken, Process, Processor } from '@nestjs/bull';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { APP_ROLE_ENV, AppRole } from '@lib/core/bootstrap/app-role';
import { RedisService } from '@lib/core/redis/redis.service';
import {
    createInMemoryLockRedis,
    InMemoryLockRedis,
} from '@lib/core/redis/testing/in-memory-lock-redis';
import { QueueNames } from '../../constants/queue-names.enum';
import { QueueModule } from '../../queue.module';
import {
    STRICT_QUEUE_OWNER_ENV,
    STRICT_QUEUE_TIMINGS,
    STRICT_QUEUES,
    strictQueueOwnerKey,
} from '../strict-queues.const';
import { FakeStrictQueue } from './helpers/fake-strict-queue';

const STRICT = QueueNames.SERVICE_GENERATE_ACTS;
const ORDINARY = QueueNames.SERVICE_DEALS;

@Processor(STRICT)
class StrictProcessor {
    @Process('job')
    handle(): void {}
}

@Processor(ORDINARY)
class OrdinaryProcessor {
    @Process('job')
    handle(): void {}
}

/**
 * Настоящие QueueModule и `@nestjs/bull`, подменены только сами очереди:
 * проверяется, что пауза стоит раньше, чем Bull подключит обработчики.
 */
describe('StrictQueueOwnerService в приложении', () => {
    const savedEnv = { ...process.env };
    let redis: InMemoryLockRedis;
    let queues: Map<QueueNames, FakeStrictQueue>;
    let app: TestingModule;

    const queue = (name: QueueNames) => queues.get(name) as FakeStrictQueue;
    const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

    const startApp = async (env: { flag?: string; role?: AppRole }) => {
        delete process.env[STRICT_QUEUE_OWNER_ENV];
        delete process.env[APP_ROLE_ENV];
        if (env.flag) process.env[STRICT_QUEUE_OWNER_ENV] = env.flag;
        if (env.role) process.env[APP_ROLE_ENV] = env.role;

        const builder = Test.createTestingModule({
            imports: [
                ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
                QueueModule,
            ],
            providers: [StrictProcessor, OrdinaryProcessor],
        })
            .overrideProvider(RedisService)
            .useValue({ getClient: () => redis.client });
        for (const [name, fake] of queues) {
            builder.overrideProvider(getQueueToken(name)).useValue(fake);
        }
        app = await builder.compile();
        await app.init();
        await wait(0);
    };

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
        redis = createInMemoryLockRedis();
        queues = new Map(
            Object.values(QueueNames).map(name => [
                name,
                new FakeStrictQueue(name, redis.client),
            ]),
        );
    });

    afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
        process.env = { ...savedEnv };
    });

    it.each([undefined, 'false', '1'])(
        'флаг %s — всё как раньше: ни паузы, ни Redis, ни таймеров, ни подмены Bull',
        async flag => {
            const untouched = queue(STRICT).processJob;
            await startApp({ flag });

            expect(jest.getTimerCount()).toBe(0);
            expect(queue(STRICT).processJob).toBe(untouched);
            await wait(10 * STRICT_QUEUE_TIMINGS.ttlMs);
            await app.close();
            for (const [name, fake] of queues) {
                const worked = name === STRICT || name === ORDINARY;
                expect(fake.calls).toEqual(
                    worked ? ['process', 'close'] : ['close'],
                );
                expect(fake.client.eval).not.toHaveBeenCalled();
            }
        },
    );

    it('с флагом строгие очереди закрыты раньше, чем подключены обработчики; остальные не тронуты', async () => {
        await startApp({ flag: 'true', role: AppRole.STANDBY });

        expect(queue(STRICT).calls).toEqual(['pause(true, true)', 'process']);
        for (const name of STRICT_QUEUES) {
            expect(queue(name).calls[0]).toBe('pause(true, true)');
        }
        const strict: readonly QueueNames[] = STRICT_QUEUES;
        const others = [...queues].filter(([name]) => !strict.includes(name));
        expect(others.length).toBeGreaterThan(0);
        for (const [, fake] of others) {
            expect(fake.calls.filter(call => call !== 'process')).toEqual([]);
        }
        await app.close();
    });

    it.each([AppRole.ACTIVE, AppRole.REHEARSAL, undefined])(
        'роль %s — берёт очередь, которую здесь разбирают, и только её',
        async role => {
            await startApp({ flag: 'true', role });

            expect(queue(STRICT).paused).toBe(false);
            for (const name of STRICT_QUEUES.filter(n => n !== STRICT)) {
                expect(redis.valueOf(strictQueueOwnerKey(name))).toBeNull();
                expect(queue(name).paused).toBe(true);
            }
            await app.close();
        },
    );

    it('резерв очередь не берёт никогда', async () => {
        await startApp({ flag: 'true', role: AppRole.STANDBY });
        await wait(20 * STRICT_QUEUE_TIMINGS.ttlMs);

        expect(queue(STRICT).client.eval).not.toHaveBeenCalled();
        expect(queue(STRICT).paused).toBe(true);
        await app.close();
    });

    it('при остановке ключ снят раньше, чем Bull закрыл соединения очереди', async () => {
        await startApp({ flag: 'true', role: AppRole.ACTIVE });
        const key = strictQueueOwnerKey(STRICT);
        expect(redis.valueOf(key)).not.toBeNull();
        const heldAtClose: (string | null)[] = [];
        queue(STRICT).onApplicationShutdown = () => {
            heldAtClose.push(redis.valueOf(key));
        };

        await app.close();

        expect(heldAtClose).toEqual([null]);
    });
});
