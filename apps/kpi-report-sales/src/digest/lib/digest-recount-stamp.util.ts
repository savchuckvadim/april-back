import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import { KPI_DIGEST_CACHE_GROUPS } from '../constants/digest.const';
import {
    KPI_DIGEST_RECOUNT_STAMP_KEY_PREFIX,
    KPI_DIGEST_RECOUNT_STAMP_TTL_SECONDS,
} from '../constants/digest-refresh.const';

/** Порт кэша для отметки «Пересчитать» (get/set партиций). */
type RecountStampCache = Pick<DigestPartitionCacheService, 'get' | 'set'>;

const stampKey = (date: IsoDate): string =>
    `${KPI_DIGEST_RECOUNT_STAMP_KEY_PREFIX}${date}`;

/**
 * Отметить начало «Пересчитать» по порталу и дню (кластерно): фон, чей
 * проход начался раньше, не запишет части поверх пересчёта. Сбой записи не
 * мешает пересчёту (fail-open).
 */
export async function markDigestRecount(
    cache: RecountStampCache,
    domain: string,
    date: IsoDate,
    nowMs: number = Date.now(),
): Promise<void> {
    try {
        await cache.set(
            domain,
            stampKey(date),
            { at: nowMs },
            KPI_DIGEST_RECOUNT_STAMP_TTL_SECONDS,
            KPI_DIGEST_CACHE_GROUPS.REFRESH,
        );
    } catch {
        // отметка — защита от гонки, не условие пересчёта
    }
}

/**
 * После начала прохода (мс) по порталу и дню началась «Пересчитать» — его
 * записи частей уже не итоговые. Сбой чтения — «нет» (как раньше).
 */
export async function isDigestRecountAfter(
    cache: RecountStampCache,
    domain: string,
    date: IsoDate,
    startedAtMs: number,
): Promise<boolean> {
    try {
        const stamp = await cache.get<{ at: number }>(domain, stampKey(date));
        return typeof stamp?.at === 'number' && stamp.at > startedAtMs;
    } catch {
        return false;
    }
}
