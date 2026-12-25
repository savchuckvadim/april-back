import { KPI_TASK_STORE_VALUE_SOURCE } from '../../task-store/source';
import {
    combineKpiSources,
    countDigestReads,
    KPI_DIGEST_READ,
    KPI_DIGEST_SECTION,
    KPI_SOURCE,
    type KpiDigestSection,
    type KpiSource,
    observeDigestSection,
} from '../../shared/metrics';
import { KPI_DIGEST_SOURCES } from '../constants/digest.const';
import type { DigestTimings } from '../types/digest-timings.type';

/** Часть дайджеста в метриках: время и откуда данные. */
export interface DigestSectionMetric {
    section: KpiDigestSection;
    source: KpiSource;
    ms: number;
}

/** Слова строки журнала → значение метки. */
const SOURCE_BY_WORD: ReadonlyMap<string, KpiSource> = new Map([
    [KPI_DIGEST_SOURCES.store, KPI_SOURCE.store],
    [KPI_TASK_STORE_VALUE_SOURCE.store, KPI_SOURCE.store],
    [KPI_DIGEST_SOURCES.bitrix, KPI_SOURCE.bitrix],
    [KPI_DIGEST_SOURCES.cache, KPI_SOURCE.cache],
]);

/** «база, Битрикс» — задачи собирались несколькими путями; нет — из кэша. */
const sourceOfWords = (words: string | undefined): KpiSource =>
    combineKpiSources(
        (words ?? '').split(', ').map(word => SOURCE_BY_WORD.get(word) ?? null),
    );

const section = (
    name: KpiDigestSection,
    words: string | undefined,
    ms: number,
): DigestSectionMetric => ({ section: name, source: sourceOfWords(words), ms });

/**
 * Замер генерации по частям. Не считалось — части нет: «просрочено» без
 * источника, презентации по требованию.
 */
export function digestSectionMetrics(
    timings: DigestTimings,
): DigestSectionMetric[] {
    const { records, calls, tasks } = timings;
    const { overdueSource, overdueMs, presentationsMs } = timings;
    const sections = [
        section(KPI_DIGEST_SECTION.records, records.source, records.ms),
        section(KPI_DIGEST_SECTION.calls, calls.source, calls.ms),
        section(KPI_DIGEST_SECTION.tasks, tasks.source, tasks.ms),
    ];
    if (overdueSource) {
        sections.push(
            section(KPI_DIGEST_SECTION.overdue, overdueSource, overdueMs),
        );
    }
    if (!timings.presentationsDeferred) {
        const source = timings.presentationsStats
            ? KPI_DIGEST_SOURCES.bitrix
            : KPI_DIGEST_SOURCES.cache;
        sections.push(
            section(KPI_DIGEST_SECTION.presentations, source, presentationsMs),
        );
    }
    return sections;
}

/** Записать замер генерации; ответ — общий источник чисел дайджеста. */
export function observeDigestTimings(timings: DigestTimings): KpiSource {
    const sections = digestSectionMetrics(timings);
    sections.forEach(({ section, source, ms }) =>
        observeDigestSection(section, source, ms),
    );
    const { tasks, presentationsStats } = timings;
    // Задачи из нашей базы в счётчике строки журнала тоже есть — их не берём.
    if (sourceOfWords(tasks.source) !== KPI_SOURCE.store) {
        countDigestReads(KPI_DIGEST_READ.tasks, tasks.tasks);
    }
    countDigestReads(KPI_DIGEST_READ.taskHistory, tasks.history);
    countDigestReads(
        KPI_DIGEST_READ.presentationRequests,
        presentationsStats?.requests ?? 0,
    );
    return combineKpiSources(sections.map(({ source }) => source));
}
