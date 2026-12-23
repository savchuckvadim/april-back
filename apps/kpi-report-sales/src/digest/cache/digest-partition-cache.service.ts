import { Injectable, Logger } from '@nestjs/common';
import { AppCacheService } from '@lib/app-cache';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { KPI_DIGEST_CACHE_APP } from '../constants/digest.const';
import { buildDigestDayKeyPrefixes } from './digest-cache-key.util';

/** Запись пакетной записи кэша дайджеста. */
export interface DigestCacheEntry {
    key: string;
    data: unknown;
    ttlSeconds: number;
    group: string;
}

/** Записей в одной транзакции пакетной записи. */
const DIGEST_CACHE_WRITE_CHUNK = 200;

/**
 * Партиции дня дайджеста поверх центрального AppCache (Redis + app_cache
 * в MySQL; инспекция — POST /app-cache/list { app: 'kpi-digest' }).
 *
 * Запись — write-through и некритична: ошибка кэша логируется, значение
 * уже посчитано и уходит клиенту. @Injectable без bitrix-состояния.
 */
@Injectable()
export class DigestPartitionCacheService {
    private readonly logger = new Logger(DigestPartitionCacheService.name);

    constructor(private readonly appCache: AppCacheService) {}

    async get<T>(domain: string, key: string): Promise<T | null> {
        return this.appCache.get<T>({
            app: KPI_DIGEST_CACHE_APP,
            domain,
            key,
        });
    }

    async set(
        domain: string,
        key: string,
        data: unknown,
        ttlSeconds: number,
        group: string,
    ): Promise<void> {
        try {
            await this.appCache.set({
                app: KPI_DIGEST_CACHE_APP,
                domain,
                key,
                data,
                ttlSeconds,
                group,
            });
        } catch (error) {
            this.logger.warn(
                `[${domain}] партиция ${key} не записана в кэш: ${
                    (error as Error).message
                }`,
            );
        }
    }

    /**
     * Пакетное чтение (порядок = порядку ключей, промах — null): один Redis
     * MGET, промахи — один запрос к БД. Для сотен мелких записей (история
     * задач, партиции задач по сотрудникам).
     */
    async getMany<T>(
        domain: string,
        keys: readonly string[],
    ): Promise<(T | null)[]> {
        if (!keys.length) return [];
        return this.appCache.getMany<T>(
            keys.map(key => ({ app: KPI_DIGEST_CACHE_APP, domain, key })),
        );
    }

    /**
     * Пакетная запись (write-through, частями по `chunkSize` записей на
     * транзакцию). Некритична, как `set`: ошибка — warn, значения уже
     * посчитаны.
     */
    async setMany(
        domain: string,
        entries: readonly DigestCacheEntry[],
        chunkSize = DIGEST_CACHE_WRITE_CHUNK,
    ): Promise<void> {
        for (let i = 0; i < entries.length; i += chunkSize) {
            const part = entries.slice(i, i + chunkSize);
            try {
                await this.appCache.setMany(
                    part.map(entry => ({
                        app: KPI_DIGEST_CACHE_APP,
                        domain,
                        key: entry.key,
                        data: entry.data,
                        ttlSeconds: entry.ttlSeconds,
                        group: entry.group,
                    })),
                );
            } catch (error) {
                this.logger.warn(
                    `[${domain}] ${part.length} записей кэша не записаны: ${
                        (error as Error).message
                    }`,
                );
            }
        }
    }

    /**
     * Пакетная запись только в Redis (без строки в app_cache): мелкие
     * значения на сутки, которым не нужна регидрация (названия задач за
     * числом). Некритична: ошибка — warn.
     */
    async setVolatileMany(
        domain: string,
        entries: readonly Omit<DigestCacheEntry, 'group'>[],
    ): Promise<void> {
        try {
            for (const entry of entries) {
                await this.appCache.setVolatile({
                    app: KPI_DIGEST_CACHE_APP,
                    domain,
                    key: entry.key,
                    data: entry.data,
                    ttlSeconds: entry.ttlSeconds,
                });
            }
        } catch (error) {
            this.logger.warn(
                `[${domain}] ${entries.length} записей кэша не записаны: ${
                    (error as Error).message
                }`,
            );
        }
    }

    /** Сброс: все партиции домена либо только партиции одного дня. */
    async reset(
        domain: string,
        date?: IsoDate,
    ): Promise<{ deletedDb: number; deletedRedis: number }> {
        if (!date) {
            const res = await this.appCache.reset({
                app: KPI_DIGEST_CACHE_APP,
                domain,
            });
            return { deletedDb: res.deletedDb, deletedRedis: res.deletedRedis };
        }
        let deletedDb = 0;
        let deletedRedis = 0;
        for (const keyPrefix of buildDigestDayKeyPrefixes(date)) {
            const res = await this.appCache.reset({
                app: KPI_DIGEST_CACHE_APP,
                domain,
                keyPrefix,
            });
            deletedDb += res.deletedDb;
            deletedRedis += res.deletedRedis;
        }
        return { deletedDb, deletedRedis };
    }

    /**
     * Тот же кэш для обычной задачи: части не пишутся, пока `superseded()` —
     * true (идёт «Пересчитать» по ключу или нажатие было позже её начала —
     * свежие части пишет пересчёт, старая задача поверх не пишет).
     */
    guarded(superseded: () => Promise<boolean>): DigestPartitionCacheService {
        return new GuardedDigestPartitionCache(this.appCache, superseded);
    }
}

/** Кэш частей обычной задачи: запись молча пропускается поверх пересчёта. */
class GuardedDigestPartitionCache extends DigestPartitionCacheService {
    constructor(
        appCache: AppCacheService,
        private readonly superseded: () => Promise<boolean>,
    ) {
        super(appCache);
    }

    override async set(
        domain: string,
        key: string,
        data: unknown,
        ttlSeconds: number,
        group: string,
    ): Promise<void> {
        if (await this.superseded()) return;
        await super.set(domain, key, data, ttlSeconds, group);
    }

    override async setMany(
        domain: string,
        entries: readonly DigestCacheEntry[],
        chunkSize?: number,
    ): Promise<void> {
        if (await this.superseded()) return;
        await super.setMany(domain, entries, chunkSize);
    }
}
