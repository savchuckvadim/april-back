import { Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Cron } from '@nestjs/schedule';
import { SchedulerType } from '@nestjs/schedule/dist/enums/scheduler-type.enum';
import { SchedulerMetadataAccessor } from '@nestjs/schedule/dist/schedule-metadata.accessor';
import Redis from 'ioredis';
import { CallSource } from '../../call-context/call-source.decorator';
import { CronOncePerCluster } from '../cron-once-per-cluster.decorator';
import {
    CRON_ONCE_PER_CLUSTER_ENV,
    CRON_RUN_CLAIM,
    CRON_RUN_CLAIM_TTL_SEC,
    claimCronRun,
    cronRunKey,
    registerCronClaimRedis,
} from '../cron-run-claim';

/** Redis из одной команды: SET … NX — общий для всех «узлов» теста. */
class FakeRedis {
    readonly keys = new Map<string, string>();
    failing = false;
    readonly set = jest.fn(
        (key: string, value: string): Promise<'OK' | null> => {
            if (this.failing) return Promise.reject(new Error('READONLY'));
            if (this.keys.has(key)) return Promise.resolve(null);
            this.keys.set(key, value);
            return Promise.resolve('OK');
        },
    );
}

class Jobs {
    runs = 0;

    @CronOncePerCluster('rescue')
    @Cron('0 * * * * *', { name: 'rescue' })
    async tick(): Promise<number> {
        await Promise.resolve();
        this.runs += 1;
        return this.runs;
    }

    // С @CallSource и в обратном порядке — метаданные @Cron всё равно на месте
    @Cron('0 */5 * * * *', { name: 'scan' })
    @CronOncePerCluster('scan')
    @CallSource('cron:scan', 'Крон: скан')
    scan(): string {
        return 'scanned';
    }
}

describe('CronOncePerCluster', () => {
    let redis: FakeRedis;
    const savedFlag = process.env[CRON_ONCE_PER_CLUSTER_ENV];

    beforeEach(() => {
        redis = new FakeRedis();
        registerCronClaimRedis(() => redis as unknown as Redis);
        process.env[CRON_ONCE_PER_CLUSTER_ENV] = 'true';
    });

    afterEach(() => {
        registerCronClaimRedis(null);
        if (savedFlag === undefined)
            delete process.env[CRON_ONCE_PER_CLUSTER_ENV];
        else process.env[CRON_ONCE_PER_CLUSTER_ENV] = savedFlag;
        jest.restoreAllMocks();
    });

    it('флаг выключен — крон работает как раньше, Redis не трогается', async () => {
        delete process.env[CRON_ONCE_PER_CLUSTER_ENV];
        const node = new Jobs();

        await expect(node.tick()).resolves.toBe(1);
        await expect(node.tick()).resolves.toBe(2);
        expect(redis.set).not.toHaveBeenCalled();
    });

    it('три узла в одну минуту — выполняет только первый', async () => {
        const nodes = [new Jobs(), new Jobs(), new Jobs()];

        await Promise.all(nodes.map(node => node.tick()));

        expect(nodes.map(node => node.runs).sort()).toEqual([0, 0, 1]);
        expect(redis.set).toHaveBeenCalledTimes(3);
    });

    it('ключ запуска — крон и минута, с TTL меньше минуты, только если его ещё нет', async () => {
        await new Jobs().tick();

        expect(redis.set).toHaveBeenCalledWith(
            expect.stringMatching(
                /^cron:once:rescue:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/,
            ),
            expect.any(String),
            'EX',
            CRON_RUN_CLAIM_TTL_SEC,
            'NX',
        );
        expect(CRON_RUN_CLAIM_TTL_SEC).toBeLessThan(60);
    });

    it('следующая минута — новый запуск, его снова можно взять', async () => {
        const at = new Date('2026-12-14T15:00:00.010Z');
        const nextMinute = new Date('2026-12-14T15:01:00.005Z');

        await expect(claimCronRun('rescue', at)).resolves.toBe(
            CRON_RUN_CLAIM.CLAIMED,
        );
        await expect(claimCronRun('rescue', at)).resolves.toBe(
            CRON_RUN_CLAIM.TAKEN,
        );
        await expect(claimCronRun('rescue', nextMinute)).resolves.toBe(
            CRON_RUN_CLAIM.CLAIMED,
        );
        expect(cronRunKey('rescue', at)).toBe(
            'cron:once:rescue:2026-12-14T15:00',
        );
    });

    it('разные кроны в одну минуту не мешают друг другу', async () => {
        const node = new Jobs();

        await node.tick();
        await expect(node.scan()).resolves.toBe('scanned');
    });

    it('Redis недоступен — тик пропущен с тревогой: лучше пропуск, чем запуск на всех узлах', async () => {
        redis.failing = true;
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation();
        const node = new Jobs();

        await expect(node.tick()).resolves.toBeUndefined();

        expect(node.runs).toBe(0);
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('Крон rescue пропущен'),
            { telegram: true },
        );
    });

    it('Redis не подключён (RedisService не создан) — тоже пропуск, а не тихий запуск везде', async () => {
        registerCronClaimRedis(null);
        jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const node = new Jobs();

        await node.tick();

        expect(node.runs).toBe(0);
    });

    it('метаданные @Cron остаются на методе — Nest schedule его находит', () => {
        const accessor = new SchedulerMetadataAccessor(new Reflector());
        const tick = Reflect.get(Jobs.prototype, 'tick') as () => unknown;
        const scan = Reflect.get(Jobs.prototype, 'scan') as () => unknown;

        expect(accessor.getSchedulerType(tick)).toBe(SchedulerType.CRON);
        expect(accessor.getCronMetadata(tick)).toMatchObject({
            name: 'rescue',
        });
        expect(accessor.getSchedulerType(scan)).toBe(SchedulerType.CRON);
        expect(accessor.getCronMetadata(scan)).toMatchObject({ name: 'scan' });
        expect(tick.name).toBe('tick');
    });
});
