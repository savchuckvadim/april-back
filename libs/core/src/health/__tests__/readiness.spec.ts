import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ReadinessService } from '../readiness/readiness.service';
import {
    evaluateGroupView,
    READINESS_DRAIN_FILE_ENV,
    READINESS_MODE_ENV,
    resolveReadinessMode,
} from '../readiness/readiness.types';
import { isDbRetryBypassed, PrismaService } from '../../prisma';
import { RedisService } from '../../redis/redis.service';

interface Fakes {
    queryRaw: jest.Mock;
    ping: jest.Mock;
}

/** Сервис с подставными Prisma и Redis; null — зависимости в приложении нет. */
function makeService(opts: { prisma?: boolean; redis?: boolean } = {}): {
    service: ReadinessService;
    fakes: Fakes;
} {
    const fakes: Fakes = {
        queryRaw: jest.fn().mockResolvedValue([{ '1': 1 }]),
        ping: jest.fn().mockResolvedValue('PONG'),
    };
    const prisma = { $queryRaw: fakes.queryRaw };
    const redis = { getClient: () => ({ ping: fakes.ping }) };
    const moduleRef = {
        get: (token: unknown) => {
            if (token === PrismaService && opts.prisma !== false) return prisma;
            if (token === RedisService && opts.redis !== false) return redis;
            throw new Error('нет в приложении');
        },
    };
    const service = new ReadinessService(moduleRef as never);
    service.onModuleInit();
    return { service, fakes };
}

describe('режим готовности', () => {
    it('пусто — single; незнакомое значение — ошибка на старте', () => {
        expect(resolveReadinessMode(undefined)).toBe('single');
        expect(resolveReadinessMode(' cluster ')).toBe('cluster');
        expect(() => resolveReadinessMode('clustr')).toThrow(
            /HEALTH_READY_MODE/,
        );
    });
});

describe('состав группы (режим cluster)', () => {
    it('главный, три ONLINE — готов', () => {
        expect(
            evaluateGroupView({ role: 'PRIMARY', online: 3, total: 3 }),
        ).toBeNull();
    });
    it('после потери одного узла (исключён из группы): главный, два ONLINE из двух — готов', () => {
        expect(
            evaluateGroupView({ role: 'PRIMARY', online: 2, total: 2 }),
        ).toBeNull();
    });
    it('один участник из трёх недоступен, большинство на месте — готов (25.12.2026: обрыв связи одного узла снимал готовность со всех)', () => {
        expect(
            evaluateGroupView({ role: 'PRIMARY', online: 2, total: 3 }),
        ).toBeNull();
    });
    it('отрезанный главный видит соседей UNREACHABLE — нет большинства (super_read_only у него 0)', () => {
        expect(
            evaluateGroupView({ role: 'PRIMARY', online: 1, total: 3 }),
        ).toBe('no_majority');
    });
    it('в группе двое, второй недоступен — нет большинства', () => {
        expect(
            evaluateGroupView({ role: 'PRIMARY', online: 1, total: 2 }),
        ).toBe('no_majority');
    });
    it('пять участников, ONLINE двое — нет большинства', () => {
        expect(
            evaluateGroupView({ role: 'PRIMARY', online: 2, total: 5 }),
        ).toBe('no_majority');
    });
    it('Router привёл не на главного — не готов', () => {
        expect(
            evaluateGroupView({ role: 'SECONDARY', online: 3, total: 3 }),
        ).toBe('not_primary');
        expect(evaluateGroupView({ role: null, online: 0, total: 0 })).toBe(
            'not_primary',
        );
    });
    it('один узел без соседей — готовым не считается', () => {
        expect(
            evaluateGroupView({ role: 'PRIMARY', online: 1, total: 1 }),
        ).toBe('no_majority');
    });
});

describe('ReadinessService', () => {
    const saved = {
        mode: process.env[READINESS_MODE_ENV],
        drain: process.env[READINESS_DRAIN_FILE_ENV],
    };
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'readiness-'));
        process.env[READINESS_DRAIN_FILE_ENV] = join(dir, 'drain');
        delete process.env[READINESS_MODE_ENV];
    });
    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
        process.env[READINESS_MODE_ENV] = saved.mode;
        process.env[READINESS_DRAIN_FILE_ENV] = saved.drain;
        if (saved.mode === undefined) delete process.env[READINESS_MODE_ENV];
        if (saved.drain === undefined)
            delete process.env[READINESS_DRAIN_FILE_ENV];
    });

    it('single: база и Redis отвечают — готов', async () => {
        const { service } = makeService();
        const result = await service.check(0);
        expect(result.ok).toBe(true);
        expect(result.mode).toBe('single');
        expect(result.checks.db.ok).toBe(true);
        expect(result.checks.redis.ok).toBe(true);
    });

    it('ошибка базы — не готов, без текста ошибки в ответе', async () => {
        const { service, fakes } = makeService();
        fakes.queryRaw.mockRejectedValueOnce(
            new Error('Access denied for user app@10.10.0.2'),
        );
        const result = await service.check(0);
        expect(result.ok).toBe(false);
        expect(result.checks.db).toEqual(
            expect.objectContaining({ ok: false, reason: 'error' }),
        );
        expect(JSON.stringify(result)).not.toContain('10.10.0.2');
    });

    it('запрос к базе идёт без повторов: готовность не ждёт базу', async () => {
        for (const mode of ['single', 'cluster']) {
            process.env[READINESS_MODE_ENV] = mode;
            const { service, fakes } = makeService();
            const bypassed: boolean[] = [];
            fakes.queryRaw.mockImplementation(() => {
                bypassed.push(isDbRetryBypassed());
                return Promise.resolve([
                    { role: 'PRIMARY', online: 3, total: 3 },
                ]);
            });

            const result = await service.check(0);

            expect(result.checks.db.ok).toBe(true);
            expect(bypassed).toEqual([true]);
        }
        expect(isDbRetryBypassed()).toBe(false);
    });

    it('Redis не ответил за 2 с — timeout', async () => {
        jest.useFakeTimers();
        try {
            const { service, fakes } = makeService();
            fakes.ping.mockReturnValueOnce(new Promise(() => undefined));
            const pending = service.check(0);
            await jest.advanceTimersByTimeAsync(2100);
            const result = await pending;
            expect(result.checks.redis).toEqual(
                expect.objectContaining({ ok: false, reason: 'timeout' }),
            );
            expect(result.ok).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it('cluster: отрезанный главный — не готов', async () => {
        process.env[READINESS_MODE_ENV] = 'cluster';
        const { service, fakes } = makeService();
        fakes.queryRaw.mockResolvedValueOnce([
            { role: 'PRIMARY', online: 1n, total: 3n },
        ]);
        const result = await service.check(0);
        expect(result.mode).toBe('cluster');
        expect(result.checks.db).toEqual(
            expect.objectContaining({
                ok: false,
                reason: 'no_majority',
            }),
        );
    });

    it('cluster: один участник из трёх недоступен — готов', async () => {
        process.env[READINESS_MODE_ENV] = 'cluster';
        const { service, fakes } = makeService();
        fakes.queryRaw.mockResolvedValueOnce([
            { role: 'PRIMARY', online: 2n, total: 3n },
        ]);
        expect((await service.check(0)).ok).toBe(true);
    });

    it('cluster: главный в здоровой группе — готов', async () => {
        process.env[READINESS_MODE_ENV] = 'cluster';
        const { service, fakes } = makeService();
        fakes.queryRaw.mockResolvedValueOnce([
            { role: 'PRIMARY', online: 3n, total: 3n },
        ]);
        expect((await service.check(0)).ok).toBe(true);
    });

    it('вывод из работы — 503 без обращения к базе и Redis', async () => {
        const { service, fakes } = makeService();
        writeFileSync(join(dir, 'drain'), '');
        const result = await service.check(0);
        expect(result).toEqual(
            expect.objectContaining({ ok: false, draining: true }),
        );
        expect(fakes.queryRaw).not.toHaveBeenCalled();
        expect(fakes.ping).not.toHaveBeenCalled();
    });

    it('в приложении нет базы и Redis — проверки пропущены, узел готов', async () => {
        const { service } = makeService({ prisma: false, redis: false });
        const result = await service.check(0);
        expect(result.ok).toBe(true);
        expect(result.checks.db.ok).toBeNull();
        expect(result.checks.redis.ok).toBeNull();
    });

    it('кэш 2 с: повторный запрос не дёргает базу', async () => {
        const { service, fakes } = makeService();
        await service.check(1000);
        await service.check(2500);
        expect(fakes.queryRaw).toHaveBeenCalledTimes(1);
        await service.check(3100);
        expect(fakes.queryRaw).toHaveBeenCalledTimes(2);
    });
});
