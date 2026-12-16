import { Injectable, Logger, OnModuleInit, Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { existsSync } from 'node:fs';
import { PrismaService, withoutDbRetry } from '../../prisma';
import { RedisService } from '../../redis/redis.service';
import {
    CheckResult,
    DEFAULT_DRAIN_FILE,
    evaluateGroupView,
    GroupView,
    READINESS_CACHE_MS,
    READINESS_CHECK_TIMEOUT_MS,
    READINESS_DRAIN_FILE_ENV,
    READINESS_MODE_ENV,
    ReadinessMode,
    ReadinessReason,
    ReadinessResult,
    resolveReadinessMode,
} from './readiness.types';

interface GroupRow {
    role: string | null;
    online: bigint | number;
    unreachable: bigint | number;
}

class CheckTimeout extends Error {}

/**
 * Готовность узла: база и Redis (подробности — readiness.types.ts).
 *
 * HealthModule подключён во всех приложениях монорепо, а Prisma и Redis есть не во всех.
 * Поэтому они берутся «по возможности» через ModuleRef: нет в приложении — проверка
 * помечается как ненастроенная (ok: null) и на итог не влияет. Обязательные зависимости
 * уронили бы старт приложений без базы или Redis.
 */
@Injectable()
export class ReadinessService implements OnModuleInit {
    private readonly logger = new Logger(ReadinessService.name);
    private mode: ReadinessMode = ReadinessMode.SINGLE;
    private prisma: PrismaService | null = null;
    private redis: RedisService | null = null;
    private cached: { at: number; result: ReadinessResult } | null = null;
    private inFlight: Promise<ReadinessResult> | null = null;

    constructor(private readonly moduleRef: ModuleRef) {}

    onModuleInit(): void {
        this.mode = resolveReadinessMode(process.env[READINESS_MODE_ENV]);
        this.prisma = this.optional(PrismaService);
        this.redis = this.optional(RedisService);
        this.logger.log(
            `готовность: режим ${this.mode}, база ${this.prisma ? 'есть' : 'нет'}, Redis ${this.redis ? 'есть' : 'нет'}`,
        );
    }

    /**
     * Результат кэшируется на 2 с и не считается параллельно: сторожа и мониторинг вместе
     * не должны нагружать базу.
     */
    async check(now: number = Date.now()): Promise<ReadinessResult> {
        if (this.cached && now - this.cached.at < READINESS_CACHE_MS)
            return this.cached.result;
        if (!this.inFlight) {
            this.inFlight = this.compute().finally(() => {
                this.inFlight = null;
            });
        }
        const result = await this.inFlight;
        this.cached = { at: now, result };
        return result;
    }

    private async compute(): Promise<ReadinessResult> {
        const drainFile =
            process.env[READINESS_DRAIN_FILE_ENV] || DEFAULT_DRAIN_FILE;
        const draining = existsSync(drainFile);
        const skipped: CheckResult = { ok: null, ms: 0 };
        // Выводимый из работы узел отвечает 503 сразу, базу и Redis не дёргаем
        const [db, redis] = draining
            ? [skipped, skipped]
            : await Promise.all([this.checkDb(), this.checkRedis()]);
        const ok = !draining && db.ok !== false && redis.ok !== false;
        return {
            ok,
            mode: this.mode,
            draining,
            checks: { db, redis },
            checkedAt: new Date().toISOString(),
        };
    }

    private async checkDb(): Promise<CheckResult> {
        const prisma = this.prisma;
        if (!prisma) return { ok: null, ms: 0 };
        // Без повторов: готовность — это «что с базой сейчас», а не ожидание базы
        return this.timed(() => withoutDbRetry(() => this.queryDb(prisma)));
    }

    private async queryDb(
        prisma: PrismaService,
    ): Promise<ReadinessReason | null> {
        if (this.mode === ReadinessMode.SINGLE) {
            await prisma.$queryRaw`SELECT 1`;
            return null;
        }
        const rows = await prisma.$queryRaw<GroupRow[]>`
            SELECT
              (SELECT MEMBER_ROLE FROM performance_schema.replication_group_members
                WHERE MEMBER_ID = @@server_uuid) AS role,
              (SELECT COUNT(*) FROM performance_schema.replication_group_members
                WHERE MEMBER_STATE = 'ONLINE') AS online,
              (SELECT COUNT(*) FROM performance_schema.replication_group_members
                WHERE MEMBER_STATE = 'UNREACHABLE') AS unreachable`;
        const row = rows[0];
        if (!row) return 'unexpected_reply';
        const view: GroupView = {
            role: row.role,
            online: Number(row.online),
            unreachable: Number(row.unreachable),
        };
        return evaluateGroupView(view);
    }

    private async checkRedis(): Promise<CheckResult> {
        const redis = this.redis;
        if (!redis) return { ok: null, ms: 0 };
        return this.timed(async () =>
            (await redis.getClient().ping()) === 'PONG'
                ? null
                : 'unexpected_reply',
        );
    }

    /** Выполнить проверку с таймаутом; вернуть код причины или null, если всё хорошо. */
    private async timed(
        run: () => Promise<ReadinessReason | null>,
    ): Promise<CheckResult> {
        const started = Date.now();
        let timer: NodeJS.Timeout | undefined;
        try {
            const reason = await Promise.race([
                run(),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(
                        () => reject(new CheckTimeout()),
                        READINESS_CHECK_TIMEOUT_MS,
                    );
                }),
            ]);
            return reason
                ? { ok: false, ms: Date.now() - started, reason }
                : { ok: true, ms: Date.now() - started };
        } catch (error) {
            return {
                ok: false,
                ms: Date.now() - started,
                reason: error instanceof CheckTimeout ? 'timeout' : 'error',
            };
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    private optional<T>(token: Type<T>): T | null {
        try {
            return this.moduleRef.get(token, { strict: false });
        } catch {
            return null;
        }
    }
}
