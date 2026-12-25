import {
    JOB_OUTCOME,
    type JobOutcome,
} from '@lib/metrics/jobs/job-metrics.const';
import { BoundedLabel } from '@lib/metrics/labels/bounded-label';
import {
    capPortalCombination,
    PortalLabel,
} from '@lib/metrics/labels/portal-label';
import {
    getOrCreateCounter,
    getOrCreateHistogram,
    quietly,
} from '@lib/metrics/registry/metric-registry.util';
import {
    KPI_JOB,
    KPI_JOB_COMBINATIONS_MAX,
    KPI_METRIC,
    KPI_PHASE_BUCKETS,
    KPI_SECONDS_BUCKETS,
    type KpiDigestRead,
    type KpiDigestSection,
    type KpiJob,
    type KpiReportPhase,
    type KpiSource,
} from './kpi-metrics.const';

/**
 * Метрики отчёта и дайджеста: что видел человек (время, первые цифры,
 * источник) и из чего время сложилось. Функции на общем реестре, а не
 * сервис: расчёты создаются через `new`, без DI. Все записи — через
 * `quietly`: сбой метрики отчёт не роняет.
 */
const jobSeconds = getOrCreateHistogram({
    name: KPI_METRIC.jobSeconds,
    help: 'Сколько считалась работа, секунды (без ожидания в очереди)',
    labelNames: ['job', 'source', 'domain'],
    buckets: KPI_SECONDS_BUCKETS,
});
const firstNumbersSeconds = getOrCreateHistogram({
    name: KPI_METRIC.firstNumbersSeconds,
    help: 'От запроса до отправки первых цифр, секунды (с ожиданием в очереди)',
    labelNames: ['job', 'domain'],
    buckets: KPI_SECONDS_BUCKETS,
});
const jobsTotal = getOrCreateCounter({
    name: KPI_METRIC.jobsTotal,
    help: 'Расчёты отчёта и дайджеста и чем кончились (каждая попытка)',
    labelNames: ['job', 'outcome', 'domain'],
});
const reportPhaseSeconds = getOrCreateHistogram({
    name: KPI_METRIC.reportPhaseSeconds,
    help: 'Этапы расчёта отчёта, секунды',
    labelNames: ['phase', 'source'],
    buckets: KPI_PHASE_BUCKETS,
});
const digestSectionSeconds = getOrCreateHistogram({
    name: KPI_METRIC.digestSectionSeconds,
    help: 'Части дайджеста, секунды',
    labelNames: ['section', 'source'],
    buckets: KPI_PHASE_BUCKETS,
});
const digestBitrixReads = getOrCreateCounter({
    name: KPI_METRIC.digestBitrixReads,
    help: 'Сколько задач, историй задач и презентационных запросов дайджест прочитал из Битрикса',
    labelNames: ['kind'],
});

const portals = new PortalLabel();
const combinations = new BoundedLabel(KPI_JOB_COMBINATIONS_MAX);

/** Расчёт закончен: число по исходу; время — только у показанного человеку. */
export const observeKpiJob = (
    job: KpiJob,
    domain: string,
    outcome: JobOutcome,
    done?: { seconds: number; source: KpiSource },
): void =>
    quietly(() => {
        // Упавшая или брошенная работа портал не подтверждает: места не занимает.
        const portal =
            outcome === JOB_OUTCOME.ok
                ? portals.admit(domain)
                : portals.peek(domain);
        jobsTotal.inc({ job, outcome, domain: portal });
        if (!done || job === KPI_JOB.digestAuto) return;
        const { source, seconds } = done;
        jobSeconds.observe(
            {
                job,
                source,
                domain: capPortalCombination(combinations, portal, job, source),
            },
            seconds,
        );
    });

/** Первые цифры ушли человеку (промежуточные или сразу итог). */
export const observeKpiFirstNumbers = (
    job: KpiJob,
    domain: string,
    seconds: number,
): void =>
    quietly(() =>
        firstNumbersSeconds.observe(
            { job, domain: portals.admit(domain) },
            seconds,
        ),
    );

/** Этап отчёта. */
export const observeReportPhase = (
    phase: KpiReportPhase,
    source: KpiSource,
    ms: number,
): void =>
    quietly(() => reportPhaseSeconds.observe({ phase, source }, ms / 1000));

/** Часть дайджеста. */
export const observeDigestSection = (
    section: KpiDigestSection,
    source: KpiSource,
    ms: number,
): void =>
    quietly(() => digestSectionSeconds.observe({ section, source }, ms / 1000));

/** Чтения дайджеста из Битрикса. */
export const countDigestReads = (kind: KpiDigestRead, count: number): void =>
    quietly(() => {
        if (count > 0) digestBitrixReads.inc({ kind }, count);
    });
