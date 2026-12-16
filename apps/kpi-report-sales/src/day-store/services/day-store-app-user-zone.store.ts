import { Injectable, Logger } from '@nestjs/common';
import type { BitrixService } from '@/modules/bitrix';
import { RedisService } from '@/core/redis/redis.service';
import {
    DAY_STORE_APP_USER_ZONE_PREFIX,
    DAY_STORE_APP_USER_ZONE_TTL_SECONDS,
    DAY_STORE_LOG_TAG,
    DAY_STORE_TOP_UP_ZONE,
} from '../constants/day-store.const';
import {
    UNKNOWN_APP_USER_ZONE,
    appUserIdOf,
    appUserZoneCacheValue,
    appUserZoneOf,
    type DayStoreAppUserZone,
    type DayStoreKnownAppUserZone,
} from '../lib/day-store-top-up-margin.util';

/** Чем читается пользователь приложения: `user.current` библиотеки Битрикса. */
export type DayStoreCurrentUserApi = Pick<BitrixService['user'], 'getCurrent'>;

/** Пояс, который можно положить в кэш: с ID пользователя и известный. */
interface DayStoreCachedAppUserZone {
    userId: string;
    zone: DayStoreKnownAppUserZone;
}

/** Ответ `user.current`: ID (если есть) и пояс. */
interface DayStoreFetchedAppUserZone {
    userId: string | null;
    zone: DayStoreAppUserZone;
}

/**
 * Пояс пользователя, под которым приложение ходит в Битрикс портала
 * (`user.current`, поля ID и TIME_ZONE), — для запаса окна правок дочитки.
 * Известный ответ (личный пояс или «не задан») с ID пользователя — в Redis
 * на час на портал, значение `{ ID, TIME_ZONE }`; копия без ID или битая —
 * перечитать. Сбой вызова, нет поля, имя не знакомо — «не известен» без
 * кэша (следующая дочитка спросит снова). Битрикс — параметром вызова: в
 * сервисе его нет.
 */
@Injectable()
export class DayStoreAppUserZoneStore {
    private readonly logger = new Logger(DayStoreAppUserZoneStore.name);

    constructor(private readonly redisService: RedisService) {}

    async zoneOf(
        domain: string,
        users: DayStoreCurrentUserApi,
    ): Promise<DayStoreAppUserZone> {
        const cached = await this.cached(domain);
        if (cached) return cached.zone;
        const fetched = await this.fetch(domain, users);
        const known = cacheableOf(fetched);
        if (known) await this.remember(domain, known);
        return fetched.zone;
    }

    /** Пояс из кэша; ключа нет, Redis не ответил, нет ID или копия битая — null. */
    private async cached(
        domain: string,
    ): Promise<DayStoreCachedAppUserZone | null> {
        const raw = await this.redisService
            .getClient()
            .get(this.key(domain))
            .catch(() => null);
        if (!raw) return null;
        try {
            const user: unknown = JSON.parse(raw);
            return cacheableOf({
                userId: appUserIdOf(user),
                zone: appUserZoneOf(user),
            });
        } catch {
            return null;
        }
    }

    /** Положить ответ в кэш на час; Redis не ответил — не страшно. */
    private async remember(
        domain: string,
        known: DayStoreCachedAppUserZone,
    ): Promise<void> {
        await this.redisService
            .getClient()
            .set(
                this.key(domain),
                appUserZoneCacheValue(known.userId, known.zone),
                'EX',
                DAY_STORE_APP_USER_ZONE_TTL_SECONDS,
            )
            .catch(() => undefined);
    }

    /** Один вызов `user.current`; сбой или нет данных — «не известен». */
    private async fetch(
        domain: string,
        users: DayStoreCurrentUserApi,
    ): Promise<DayStoreFetchedAppUserZone> {
        try {
            const response = await users.getCurrent();
            const user: unknown = response?.result;
            const zone = appUserZoneOf(user);
            if (zone.zone === DAY_STORE_TOP_UP_ZONE.unknown) {
                this.warnUnknown(domain, 'в ответе нет известного TIME_ZONE');
            }
            return { userId: appUserIdOf(user), zone };
        } catch (error) {
            this.warnUnknown(
                domain,
                error instanceof Error ? error.message : String(error),
            );
            return { userId: null, zone: UNKNOWN_APP_USER_ZONE };
        }
    }

    private warnUnknown(domain: string, reason: string): void {
        this.logger.warn(
            `${DAY_STORE_LOG_TAG} ${domain} пояс пользователя приложения ` +
                `не известен (user.current: ${reason}) — прежний запас окна правок`,
        );
    }

    private key(domain: string): string {
        return `${DAY_STORE_APP_USER_ZONE_PREFIX}:${domain}`;
    }
}

/** Ответ годится в кэш: есть ID пользователя и пояс известен (личный или не задан). */
function cacheableOf(
    fetched: DayStoreFetchedAppUserZone,
): DayStoreCachedAppUserZone | null {
    const { userId, zone } = fetched;
    if (userId === null || zone.zone === DAY_STORE_TOP_UP_ZONE.unknown) {
        return null;
    }
    return { userId, zone };
}
