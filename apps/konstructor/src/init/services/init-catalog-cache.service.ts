import { Injectable, Logger, Optional } from '@nestjs/common';
import { readCatalogVersion } from '@lib/core/catalog-version';
import { RedisJsonCache } from '@lib/core/redis/redis-json-cache';
import { RedisService } from '@lib/core/redis/redis.service';
import { withRedisTimeout } from '@lib/core/redis/redis-timeout';
import { RabsVatService } from '@lib/garant';
import { SingleFlight } from '../../modules/requisites-lookup/lib/single-flight';
import type {
    KonstructorInitDataDto,
    KonstructorInitDataResponseDto,
} from '../dto/response-init-data.dto';
import { KonstructorInitUseCase } from '../konstructor-init.use-case';
import {
    INIT_CATALOG_CACHE_TTL_SEC,
    INIT_CATALOG_ENTRY_TIMEOUT_MS,
    INIT_CATALOG_FRESH_MS,
    initCatalogCacheKey,
    isInitCatalogCacheEntry,
    type InitCatalogCacheEntry,
} from '../lib/init-catalog-cache';
import { composeInitCatalogVersion } from '../lib/init-catalog-version';

/** Собранный каталог и версия, с которой сборка началась */
interface BuiltCatalog {
    catalog: KonstructorInitDataDto;
    version: string | null;
}

/**
 * Каталог конструктора из Redis: stale-while-revalidate (решение владельца
 * 23.12: открытие без ожидания, обновление незаметно).
 *
 * - запись с текущей версией и моложе 6 ч — отдаётся как есть;
 * - запись с другой версией или старше 6 ч — отдаётся сразу со своей старой
 *   версией, каталог пересобирается в фоне; следующее открытие получит новый;
 * - записи нет — каталог собирается из базы в запросе, как раньше.
 *
 * В кэш кладётся только полная сборка (ни один раздел не вернул null) и
 * только если версия не сменилась, пока шла сборка: иначе под новой версией
 * лёг бы каталог без последней правки. Сборки одного домена в процессе
 * идут по одной (single-flight): одновременные промахи и фоновые пересборки
 * ждут общую.
 *
 * Redis не подключён, не ответил вовремя или упал — каталог собирается из
 * базы, ответ уходит с version: null.
 */
@Injectable()
export class InitCatalogCacheService {
    private readonly logger = new Logger(InitCatalogCacheService.name);
    private readonly cache: RedisJsonCache<InitCatalogCacheEntry>;
    private readonly builds = new SingleFlight<BuiltCatalog>();

    constructor(
        private readonly useCase: KonstructorInitUseCase,
        private readonly rabsVat: RabsVatService,
        @Optional() private readonly redis?: RedisService,
    ) {
        this.cache = new RedisJsonCache(redis, {
            name: 'konstructor-init',
            ttlSec: INIT_CATALOG_CACHE_TTL_SEC,
            guard: isInitCatalogCacheEntry,
        });
    }

    /** Текущая версия каталога; null — неизвестна (Redis недоступен) */
    async version(): Promise<string | null> {
        const token = await readCatalogVersion(this.redis?.getClient());
        if (token === null) return null;
        return composeInitCatalogVersion(
            token,
            await this.rabsVat.coefficient(),
        );
    }

    async data(domain: string): Promise<KonstructorInitDataResponseDto> {
        const [version, entry] = await Promise.all([
            this.version(),
            this.readEntry(domain),
        ]);
        if (version !== null && entry) {
            if (entry.version !== version || this.isAged(entry)) {
                this.refresh(domain);
            }
            return { ...entry.catalog, version: entry.version };
        }
        const built = await this.build(domain);
        return { ...built.catalog, version: built.version };
    }

    private async readEntry(
        domain: string,
    ): Promise<InitCatalogCacheEntry | undefined> {
        if (this.redis?.getClient().status !== 'ready') return undefined;
        return withRedisTimeout(
            this.cache.get(initCatalogCacheKey(domain)),
            INIT_CATALOG_ENTRY_TIMEOUT_MS,
            undefined,
        );
    }

    private isAged(entry: InitCatalogCacheEntry): boolean {
        return Date.now() - entry.builtAt >= INIT_CATALOG_FRESH_MS;
    }

    /** Фоновая пересборка: запрос её не ждёт, ошибка только в лог */
    private refresh(domain: string): void {
        this.build(domain).catch((error: unknown) => {
            const text = error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `Фоновая пересборка каталога ${domain} не удалась: ${text}`,
            );
        });
    }

    private build(domain: string): Promise<BuiltCatalog> {
        return this.builds.run(domain, () => this.rebuild(domain));
    }

    private async rebuild(domain: string): Promise<BuiltCatalog> {
        const version = await this.version();
        const builtAt = Date.now();
        const { catalog, complete } = await this.useCase.assemble(domain);
        if (!complete) {
            this.logger.warn(
                `Каталог ${domain} собран не полностью (раздел не прочитался из базы): в кэш не кладётся`,
            );
        } else if (version !== null && (await this.version()) === version) {
            // Запись не ждём: ответ уже собран, сбой Redis RedisJsonCache гасит сам
            void this.cache.set(initCatalogCacheKey(domain), {
                version,
                builtAt,
                catalog,
            });
        }
        return { catalog, version };
    }
}
