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
 * Запись в Redis не прошла (любая ошибка, в том числе READONLY зеркала):
 * пересобранный каталог положить некуда, поэтому фоновая пересборка
 * устаревшей записи домена — не чаще раза в 10 минут.
 */
export const INIT_CATALOG_STORE_FAILED_REFRESH_MS = 10 * 60 * 1000;

/** Ключ записи кэша каталога портала */
export const initCatalogCacheKey = (domain: string): string =>
    `konstructor:init:${INIT_CATALOG_SCHEMA}:${domain}`;

/**
 * Ключ меты записи: init/version читает только её, без каталога в сотни
 * килобайт. Пишется после записи, тем же сроком.
 */
export const initCatalogMetaKey = (domain: string): string =>
    `${initCatalogCacheKey(domain)}:meta`;

/** Мета записи: её версия, при каком источнике и когда собрана */
export interface InitCatalogCacheMeta {
    /** Версия для фронта — отпечаток содержимого (initCatalogContentVersion) */
    version: string;
    /** Источник сборки (composeInitCatalogSource): по нему видно, устарела ли запись */
    source: string;
    /** Начало сборки, мс с эпохи: по нему считается «моложе 6 ч» */
    builtAt: number;
}

/** Каталог портала в Redis вместе с метой */
export interface InitCatalogCacheEntry extends InitCatalogCacheMeta {
    catalog: KonstructorInitDataDto;
}

/**
 * Запись в JSON без второй сериализации каталога: каталог уже превращён в
 * строку ради отпечатка содержимого, а весит он сотни килобайт.
 */
export const serializeInitCatalogEntry = (
    meta: InitCatalogCacheMeta,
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

/** Форма меты, которую могла оставить прошлая версия кода */
export const isInitCatalogCacheMeta = (
    value: unknown,
): value is InitCatalogCacheMeta =>
    isRecord(value) &&
    typeof value.version === 'string' &&
    typeof value.source === 'string' &&
    typeof value.builtAt === 'number';

/** Форма записи, которую могла оставить прошлая версия кода */
export const isInitCatalogCacheEntry = (
    value: unknown,
): value is InitCatalogCacheEntry =>
    // сначала Record: у меты поля catalog нет, а проверить его нужно
    isRecord(value) &&
    isInitCatalogCacheMeta(value) &&
    isCatalog(value.catalog);
