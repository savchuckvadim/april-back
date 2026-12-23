import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import { KPI_DIGEST_CACHE_GROUPS } from '../constants/digest.const';
import {
    KPI_DIGEST_REFRESH_HEALTHY_INTERVALS,
    KPI_DIGEST_REFRESH_STATE_KEY,
    KPI_DIGEST_REFRESH_STATE_TTL_SECONDS,
} from '../constants/digest-refresh.const';

/** Порт кэша для состояния обновления (get/set партиций). */
type RefreshStateCache = Pick<DigestPartitionCacheService, 'get' | 'set'>;

/**
 * Состояние фонового обновления портала (кластерное, AppCache): последняя
 * попытка и последнее УДАЧНОЕ обновление. Попытка пишется в начале, чтобы
 * упавший портал не долбили каждую минуту; по удачному судят, жив ли фон.
 */
export interface DigestRefreshState {
    /** Начало последней попытки (ISO). */
    at: string;
    /** Конец последнего удачного обновления (ISO); нет — ещё не было. */
    okAt?: string;
}

export const readDigestRefreshState = (
    cache: RefreshStateCache,
    domain: string,
): Promise<DigestRefreshState | null> =>
    cache.get<DigestRefreshState>(domain, KPI_DIGEST_REFRESH_STATE_KEY);

export const writeDigestRefreshState = (
    cache: RefreshStateCache,
    domain: string,
    state: DigestRefreshState,
): Promise<void> =>
    cache.set(
        domain,
        KPI_DIGEST_REFRESH_STATE_KEY,
        state,
        KPI_DIGEST_REFRESH_STATE_TTL_SECONDS,
        KPI_DIGEST_CACHE_GROUPS.REFRESH,
    );

/**
 * Фон портала жив: удачное обновление было не раньше
 * `KPI_DIGEST_REFRESH_HEALTHY_INTERVALS` интервалов назад. Сбой чтения
 * кэша — «не жив» (части свежеют коротким буфером, не застывают).
 */
export async function isDigestRefreshHealthy(
    cache: RefreshStateCache,
    domain: string,
    intervalMin: number,
    now: Date = new Date(),
): Promise<boolean> {
    if (intervalMin <= 0) return false;
    try {
        const state = await readDigestRefreshState(cache, domain);
        const okAt = state?.okAt ? Date.parse(state.okAt) : NaN;
        if (!Number.isFinite(okAt)) return false;
        return (
            now.getTime() - okAt <=
            KPI_DIGEST_REFRESH_HEALTHY_INTERVALS * intervalMin * 60 * 1000
        );
    } catch {
        return false;
    }
}
