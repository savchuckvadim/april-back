import { KPI_SOURCE, type KpiSource } from './kpi-metrics.const';

/** Числа из нашей базы или из Битрикса. */
export const kpiSourceOf = (fromStore: boolean): KpiSource =>
    fromStore ? KPI_SOURCE.store : KPI_SOURCE.bitrix;

/**
 * Общий источник по частям: одинаковые — он и есть, разные — `mixed`.
 * Кэш в счёт не идёт (числа взяты раньше); всё из кэша — `cache`.
 */
export function combineKpiSources(
    sources: readonly (KpiSource | null)[],
): KpiSource {
    const read = new Set(
        sources.filter(source => source && source !== KPI_SOURCE.cache),
    );
    const [only] = read;
    if (!only) return KPI_SOURCE.cache;
    return read.size > 1 ? KPI_SOURCE.mixed : only;
}
