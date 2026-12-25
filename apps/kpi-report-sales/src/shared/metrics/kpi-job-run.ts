import {
    JOB_OUTCOME,
    type JobOutcome,
} from '@lib/metrics/jobs/job-metrics.const';
import {
    type JobTimes,
    jobAgeSeconds,
} from '@lib/metrics/jobs/job-timing.util';
import { observeKpiFirstNumbers, observeKpiJob } from './kpi-metrics';
import { KPI_JOB, type KpiJob, type KpiSource } from './kpi-metrics.const';

/** Задача очереди отчётов: портал и отметки времени Bull. */
type KpiQueueJob = JobTimes & { data: { domain: string } };

/** Работы, у которых цифры приходят по частям: первые — отдельная метрика. */
const JOBS_WITH_FIRST_NUMBERS: ReadonlySet<KpiJob> = new Set([
    KPI_JOB.report,
    KPI_JOB.digest,
]);

/** Замер одного расчёта. Не Injectable: живёт одну попытку задачи. */
export class KpiJobRun {
    private readonly startedAt = Date.now();
    private firstSent = false;
    private settled = false;

    constructor(
        private readonly kind: KpiJob,
        private readonly job: KpiQueueJob,
    ) {}

    /** Человеку ушли цифры; считаются только первые. */
    firstNumbers(): void {
        if (this.firstSent || !JOBS_WITH_FIRST_NUMBERS.has(this.kind)) return;
        this.firstSent = true;
        const seconds = jobAgeSeconds(this.job);
        if (seconds !== null) {
            observeKpiFirstNumbers(this.kind, this.job.data.domain, seconds);
        }
    }

    /** Итог ушёл человеку. */
    done(source: KpiSource): void {
        this.firstNumbers();
        const seconds = (Date.now() - this.startedAt) / 1000;
        this.settle(JOB_OUTCOME.ok, { seconds, source });
    }

    /** Считается первый исход: сбой после ушедшего итога — не сбой отчёта. */
    settle(
        outcome: JobOutcome,
        done?: { seconds: number; source: KpiSource },
    ): void {
        if (this.settled) return;
        this.settled = true;
        observeKpiJob(this.kind, this.job.data.domain, outcome, done);
    }
}

/**
 * Обернуть попытку задачи замером: исключение — `failed` (и летит дальше),
 * вернулась без `run.done` — остановлена, её результат уже не нужен.
 */
export async function trackKpiJob(
    kind: KpiJob,
    job: KpiQueueJob,
    work: (run: KpiJobRun) => Promise<void>,
): Promise<void> {
    const run = new KpiJobRun(kind, job);
    try {
        await work(run);
        run.settle(JOB_OUTCOME.superseded);
    } catch (error) {
        run.settle(JOB_OUTCOME.failed);
        throw error;
    }
}
