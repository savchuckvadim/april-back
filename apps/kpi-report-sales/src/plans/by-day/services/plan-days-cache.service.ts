import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { RedisService } from '@/core/redis/redis.service';
import {
    PLAN_DAYS_CACHE_PREFIX,
    PLAN_DAYS_CACHE_TTL_SECONDS,
    PLAN_DAYS_LOG_TAG,
    planDomainKey,
} from '../constants/plan-days.const';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Недолгий кэш расчёта планов (как у остальных чтений портала, 2 минуты).
 * Сброс — сменой поколения портала: любая правка норм, дней или правок
 * увеличивает счётчик `kpi-plans:{domain}:gen`, ключи старого поколения
 * больше не читаются и сами истекают.
 *
 * Ключ берётся ОДИН раз до чтения базы (`keyFor`) и им же пишется
 * результат: расчёт, начатый до правки, ляжет под старое поколение и не
 * будет прочитан. Сбой Redis — «кэша нет» (расчёт из базы), не ошибка.
 */
@Injectable()
export class PlanDaysCacheService {
    private readonly logger = new Logger(PlanDaysCacheService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Ключ запроса в текущем поколении портала; Redis недоступен — null. */
    async keyFor(domain: string, request: string): Promise<string | null> {
        try {
            const generation =
                (await this.redisService
                    .getClient()
                    .get(this.generationKey(domain))) ?? '0';
            const hash = createHash('sha1').update(request).digest('hex');
            return `${PLAN_DAYS_CACHE_PREFIX}:${planDomainKey(domain)}:${generation}:${hash}`;
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: поколение кэша планов не прочитано — ${messageOf(error)}`,
            );
            return null;
        }
    }

    async get<T>(key: string | null): Promise<T | null> {
        if (!key) return null;
        try {
            const raw = await this.redisService.getClient().get(key);
            return raw ? (JSON.parse(raw) as T) : null;
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} кэш планов ${key} не прочитан — ${messageOf(error)}`,
            );
            return null;
        }
    }

    async set<T>(key: string | null, value: T): Promise<void> {
        if (!key) return;
        try {
            await this.redisService
                .getClient()
                .set(
                    key,
                    JSON.stringify(value),
                    'EX',
                    PLAN_DAYS_CACHE_TTL_SECONDS,
                );
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} кэш планов ${key} не записан — ${messageOf(error)}`,
            );
        }
    }

    /** Сброс после правки: новое поколение портала. */
    async invalidate(domain: string): Promise<void> {
        try {
            await this.redisService
                .getClient()
                .incr(this.generationKey(domain));
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: кэш планов не сброшен (до 2 минут старые числа) — ${messageOf(error)}`,
            );
        }
    }

    private generationKey(domain: string): string {
        return `${PLAN_DAYS_CACHE_PREFIX}:${planDomainKey(domain)}:gen`;
    }
}
