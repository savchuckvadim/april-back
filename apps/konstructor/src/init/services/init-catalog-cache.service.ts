import { Injectable, Logger, Optional } from '@nestjs/common';
import {
    catalogRedisWritesPaused,
    noteCatalogRedisWriteError,
    readCatalogVersion,
} from '@lib/core/catalog-version';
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
    INIT_CATALOG_PAUSED_REFRESH_MS,
    initCatalogCacheKey,
    isInitCatalogCacheEntry,
    serializeInitCatalogEntry,
    type InitCatalogCacheEntry,
} from '../lib/init-catalog-cache';
import {
    composeInitCatalogSource,
    initCatalogContentVersion,
} from '../lib/init-catalog-version';

/** Собранный каталог и его версия (null — сборка неполная) */
interface BuiltCatalog {
    catalog: KonstructorInitDataDto;
    version: string | null;
}

/**
 * Каталог конструктора из Redis: stale-while-revalidate (решение владельца
 * 23.12: открытие без ожидания, обновление незаметно).
 *
 * - запись с текущим источником и моложе 6 ч — отдаётся как есть;
 * - запись с другим источником или старше 6 ч — отдаётся сразу, каталог
 *   пересобирается в фоне; следующее открытие получит новый;
 * - записи нет — каталог собирается из базы в запросе, как раньше.
 *
 * Версия ответа — отпечаток содержимого (initCatalogContentVersion): фронт
 * сравнивает его с POST init/version и скачивает каталог, только когда
 * содержимое действительно поменялось. Источник (токен, НДС, код) решает
 * лишь, пора ли пересобрать запись.
 *
 * В кэш кладётся только полная сборка (ни один раздел не вернул null) и
 * только если источник не сменился, пока шла сборка: иначе под новым
 * источником лёг бы каталог без последней правки. Сборки одного домена в
 * процессе идут по одной (single-flight).
 *
 * Redis не подключён, не ответил вовремя или упал — каталог собирается из
 * базы. Redis только для чтения — запись приостанавливается, фоновые
 * пересборки устаревшей записи идут не чаще раза в 10 минут на домен.
 */
@Injectable()
export class InitCatalogCacheService {
    private readonly logger = new Logger(InitCatalogCacheService.name);
    private readonly cache: RedisJsonCache<InitCatalogCacheEntry>;
    private readonly builds = new SingleFlight<BuiltCatalog>();
    /**
     * Последняя фоновая пересборка домена: пока запись в Redis приостановлена
     * (READONLY), следующая — не раньше чем через 10 минут
     */
    private readonly lastRefreshAt = new Map<string, number>();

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

    /**
     * Версия каталога домена — та, что отдаст init/data: версия записи кэша,
     * свежей или устаревшей (устаревшая заодно пересобирается в фоне).
     * Записи нет или Redis недоступен — null: фронт скачает init/data.
     * Синхронно каталог здесь не собирается.
     */
    async version(domain: string): Promise<string | null> {
        const [source, entry] = await Promise.all([
            this.source(),
            this.readEntry(domain),
        ]);
        if (source === null || !entry) return null;
        if (this.isStale(entry, source)) this.refresh(domain, source);
        return entry.version;
    }

    async data(domain: string): Promise<KonstructorInitDataResponseDto> {
        const [source, entry] = await Promise.all([
            this.source(),
            this.readEntry(domain),
        ]);
        if (source !== null && entry) {
            if (this.isStale(entry, source)) this.refresh(domain, source);
            return { ...entry.catalog, version: entry.version };
        }
        const built = await this.build(domain, source);
        return { ...built.catalog, version: built.version };
    }

    /** Текущий источник сборки; null — Redis недоступен */
    private async source(): Promise<string | null> {
        const token = await readCatalogVersion(this.redis?.getClient());
        if (token === null) return null;
        return composeInitCatalogSource(
            token,
            await this.rabsVat.coefficient(),
        );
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

    private isStale(entry: InitCatalogCacheEntry, source: string): boolean {
        return (
            entry.source !== source ||
            Date.now() - entry.builtAt >= INIT_CATALOG_FRESH_MS
        );
    }

    /** Фоновая пересборка: запрос её не ждёт, ошибка только в лог */
    private refresh(domain: string, source: string): void {
        const now = Date.now();
        const last = this.lastRefreshAt.get(domain);
        if (
            catalogRedisWritesPaused() &&
            last !== undefined &&
            now - last < INIT_CATALOG_PAUSED_REFRESH_MS
        ) {
            return;
        }
        this.lastRefreshAt.set(domain, now);
        this.build(domain, source).catch((error: unknown) => {
            const text = error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `Фоновая пересборка каталога ${domain} не удалась: ${text}`,
            );
        });
    }

    /** source — уже прочитанный источник: второй раз в начале сборки его не читаем */
    private build(
        domain: string,
        source: string | null,
    ): Promise<BuiltCatalog> {
        return this.builds.run(domain, () => this.rebuild(domain, source));
    }

    private async rebuild(
        domain: string,
        source: string | null,
    ): Promise<BuiltCatalog> {
        const builtAt = Date.now();
        const { catalog, complete } = await this.useCase.assemble(domain);
        if (!complete) {
            this.logger.warn(
                `Каталог ${domain} собран не полностью (раздел не прочитался из базы): в кэш не кладётся`,
            );
            return { catalog, version: null };
        }
        const catalogJson = JSON.stringify(catalog);
        const version = initCatalogContentVersion(catalogJson);
        if (source !== null && (await this.source()) === source) {
            // Запись не ждём: ответ уже собран, сбой Redis store гасит сам
            void this.store(
                domain,
                serializeInitCatalogEntry(
                    { version, source, builtAt },
                    catalogJson,
                ),
            );
        }
        return { catalog, version };
    }

    private async store(domain: string, payload: string): Promise<void> {
        const client = this.redis?.getClient();
        if (!client || client.status !== 'ready') return;
        if (catalogRedisWritesPaused()) return;
        try {
            await client.set(
                initCatalogCacheKey(domain),
                payload,
                'EX',
                INIT_CATALOG_CACHE_TTL_SEC,
            );
        } catch (error) {
            noteCatalogRedisWriteError(error);
        }
    }
}
