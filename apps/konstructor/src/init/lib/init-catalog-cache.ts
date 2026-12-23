import type { KonstructorInitDataDto } from '../dto/response-init-data.dto';
import { INIT_CATALOG_SCHEMA } from './init-catalog-version';

/**
 * Запись моложе этого и с текущим источником отдаётся как есть. Старше или с
 * другим источником — тоже отдаётся сразу, но каталог пересобирается в фоне.
 */
export const INIT_CATALOG_FRESH_MS = 6 * 60 * 60 * 1000;

/**
 * Жёсткий срок записи в Redis, секунд: неделю после последней сборки
 * портал открывает конструктор без ожидания, даже если каталог менялся.
 */
export const INIT_CATALOG_CACHE_TTL_SEC = 7 * 24 * 60 * 60;

/** Сколько ждать запись из Redis, мс: дольше — дешевле собрать из базы */
export const INIT_CATALOG_ENTRY_TIMEOUT_MS = 500;

/**
 * Redis только для чтения (зеркало): пересобранный каталог положить некуда,
 * поэтому фоновая пересборка устаревшей записи — не чаще раза в 10 минут
 * на домен.
 */
export const INIT_CATALOG_PAUSED_REFRESH_MS = 10 * 60 * 1000;

/** Ключ записи кэша каталога портала */
export const initCatalogCacheKey = (domain: string): string =>
    `konstructor:init:${INIT_CATALOG_SCHEMA}:${domain}`;

/** Каталог портала в Redis: его версия, при каком источнике и когда собран */
export interface InitCatalogCacheEntry {
    /** Версия для фронта — отпечаток содержимого (initCatalogContentVersion) */
    version: string;
    /** Источник сборки (composeInitCatalogSource): по нему видно, устарела ли запись */
    source: string;
    /** Начало сборки, мс с эпохи: по нему считается «моложе 6 ч» */
    builtAt: number;
    catalog: KonstructorInitDataDto;
}

/**
 * Запись в JSON без второй сериализации каталога: каталог уже превращён в
 * строку ради отпечатка содержимого, а весит он сотни килобайт.
 */
export const serializeInitCatalogEntry = (
    meta: Omit<InitCatalogCacheEntry, 'catalog'>,
    catalogJson: string,
): string =>
    `{"version":${JSON.stringify(meta.version)},"source":${JSON.stringify(meta.source)},"builtAt":${meta.builtAt},"catalog":${catalogJson}}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isCatalog = (value: unknown): value is KonstructorInitDataDto =>
    isRecord(value) &&
    isRecord(value.complects) &&
    Array.isArray(value.infoblocks) &&
    Array.isArray(value.regions) &&
    isRecord(value.contracts) &&
    Array.isArray(value.supplies) &&
    Array.isArray(value.prices) &&
    isRecord(value.services) &&
    Array.isArray(value.measures);

/** Форма записи, которую могла оставить прошлая версия кода */
export const isInitCatalogCacheEntry = (
    value: unknown,
): value is InitCatalogCacheEntry =>
    isRecord(value) &&
    typeof value.version === 'string' &&
    typeof value.source === 'string' &&
    typeof value.builtAt === 'number' &&
    isCatalog(value.catalog);
