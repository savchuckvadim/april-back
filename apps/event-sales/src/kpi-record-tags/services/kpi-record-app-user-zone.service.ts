import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import type { BitrixService } from '@/modules/bitrix';
import { isKnownTimeZone } from '../lib/kpi-record-dates';

/** Чем спросить пользователя приложения: `user.current`. */
export type KpiRecordCurrentUserApi = Pick<BitrixService['user'], 'getCurrent'>;

/** Кэш пояса пользователя приложения на портал. */
const APP_USER_ZONE = {
    keyPrefix: 'kpi-record-tags:app-user-zone',
    ttlSeconds: 60 * 60,
    field: 'TIME_ZONE',
} as const;

/** Пояс: личный (имя IANA) либо не задан (null — пояс портала). */
interface CachedZone {
    zone: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Личный пояс пользователя, под которым приложение ходит в Битрикс портала
 * (`user.current`, TIME_ZONE): в нём Битрикс отдаёт системные даты списков
 * (DATE_CREATE). Не задан — null (даты в поясе портала). Ответ — в Redis на
 * час; сбой вызова или незнакомое имя — null без кэша (окно «72 часа»
 * считается по поясу портала, как раньше). Битрикс — параметром вызова.
 */
@Injectable()
export class KpiRecordAppUserZoneService {
    private readonly logger = new Logger(KpiRecordAppUserZoneService.name);

    constructor(private readonly redis: RedisService) {}

    async zoneOf(
        domain: string,
        users: KpiRecordCurrentUserApi,
    ): Promise<string | null> {
        const cached = await this.cached(domain);
        if (cached) return cached.zone;
        try {
            const response = await users.getCurrent();
            const user: unknown = response?.result;
            const raw = isRecord(user) ? user[APP_USER_ZONE.field] : undefined;
            if (raw === null || raw === '') {
                await this.remember(domain, { zone: null });
                return null;
            }
            if (typeof raw === 'string' && isKnownTimeZone(raw)) {
                await this.remember(domain, { zone: raw });
                return raw;
            }
            this.logger.warn(
                `[${domain}] пояс пользователя приложения не известен — ` +
                    'время записей читается в поясе портала',
            );
            return null;
        } catch (error) {
            this.logger.warn(
                `[${domain}] user.current не прочитан — время записей в ` +
                    `поясе портала (${(error as Error).message})`,
            );
            return null;
        }
    }

    private async cached(domain: string): Promise<CachedZone | null> {
        const raw = await this.redis
            .getClient()
            .get(this.key(domain))
            .catch(() => null);
        if (!raw) return null;
        try {
            const value: unknown = JSON.parse(raw);
            if (!isRecord(value) || !('zone' in value)) return null;
            const zone = value.zone;
            if (zone === null) return { zone: null };
            return typeof zone === 'string' && isKnownTimeZone(zone)
                ? { zone }
                : null;
        } catch {
            return null;
        }
    }

    private async remember(domain: string, value: CachedZone): Promise<void> {
        await this.redis
            .getClient()
            .set(
                this.key(domain),
                JSON.stringify(value),
                'EX',
                APP_USER_ZONE.ttlSeconds,
            )
            .catch(() => undefined);
    }

    private key(domain: string): string {
        return `${APP_USER_ZONE.keyPrefix}:${domain.trim().toLowerCase()}`;
    }
}
