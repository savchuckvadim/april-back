/**
 * Кэш справочников презентаций дня (товарные строки, названия) поверх кэша
 * партиций дайджеста. Некритичен: сбой чтения — промах (читаем Битрикс),
 * сбой записи — молча (значения уже посчитаны, кэш партиций сам пишет warn).
 */
import type {
    DigestCacheEntry,
    DigestPartitionCacheService,
} from '../cache/digest-partition-cache.service';
import { KPI_DIGEST_CACHE_GROUPS } from '../constants/digest.const';

/** Кэш справочников портала: пакетно, по ключам. */
export interface DigestRefsCache {
    domain: string;
    store: Pick<DigestPartitionCacheService, 'getMany' | 'setMany'>;
}

/** Значения по ключам (порядок ключей); нет кэша или сбой — промахи. */
export async function readRefs<T>(
    cache: DigestRefsCache | undefined,
    keys: readonly string[],
): Promise<(T | null)[]> {
    if (!cache || !keys.length) return keys.map(() => null);
    try {
        return await cache.store.getMany<T>(cache.domain, keys);
    } catch {
        return keys.map(() => null);
    }
}

/** Записать справочники (группа refs); нет кэша или сбой — без записи. */
export async function writeRefs(
    cache: DigestRefsCache | undefined,
    entries: readonly Omit<DigestCacheEntry, 'group'>[],
): Promise<void> {
    if (!cache || !entries.length) return;
    try {
        await cache.store.setMany(
            cache.domain,
            entries.map(entry => ({
                ...entry,
                group: KPI_DIGEST_CACHE_GROUPS.REFS,
            })),
        );
    } catch {
        // Кэш справочников только экономит запросы — без него всё верно.
    }
}

/** DATE_MODIFY сделки → мс; не разобрать — null (тогда без кэша). */
export function modifiedAtOf(raw: unknown): number | null {
    if (typeof raw !== 'string' || !raw) return null;
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
}
