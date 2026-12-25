import { KPI_JOB, KPI_METRIC, KPI_SOURCE } from '../kpi-metrics.const';
import { trackKpiJob } from '../kpi-job-run';
import { breakMetric, metricRows, resetMetrics } from './metric-rows.fixture';

const DOMAIN = 'run-spec.bitrix24.ru';
const QUEUED = 1_800_000_000_000;
/** Воркер взял задачу через 3 с после постановки. */
const TAKEN = QUEUED + 3_000;

const jobOf = (domain = DOMAIN) => ({
    data: { domain },
    timestamp: QUEUED,
    processedOn: TAKEN,
});

const pass = (ms: number) => jest.advanceTimersByTime(ms);

describe('trackKpiJob: замер одного расчёта', () => {
    beforeEach(() => {
        jest.useFakeTimers({ now: TAKEN });
        resetMetrics();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('отчёт по частям: первые цифры — от запроса, счёт — без очереди', async () => {
        await trackKpiJob(KPI_JOB.report, jobOf(), run => {
            pass(2_000);
            run.firstNumbers();
            pass(4_000);
            run.firstNumbers();
            run.done(KPI_SOURCE.mixed);
            return Promise.resolve();
        });
        expect(await metricRows(KPI_METRIC.firstNumbersSeconds, 'sum')).toEqual(
            [{ job: 'report', domain: DOMAIN, value: 5 }],
        );
        expect(await metricRows(KPI_METRIC.jobSeconds, 'sum')).toEqual([
            { job: 'report', source: 'mixed', domain: DOMAIN, value: 6 },
        ]);
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            { job: 'report', outcome: 'ok', domain: DOMAIN, value: 1 },
        ]);
    });

    it('без промежуточных ответов первые цифры — сам итог', async () => {
        await trackKpiJob(KPI_JOB.digest, jobOf(), run => {
            pass(1_000);
            run.done(KPI_SOURCE.cache);
            return Promise.resolve();
        });
        expect(await metricRows(KPI_METRIC.firstNumbersSeconds, 'sum')).toEqual(
            [{ job: 'digest', domain: DOMAIN, value: 4 }],
        );
    });

    it('статистика звонков приходит целиком — первых цифр нет', async () => {
        await trackKpiJob(KPI_JOB.calling, jobOf(), run => {
            run.done(KPI_SOURCE.store);
            return Promise.resolve();
        });
        expect(
            await metricRows(KPI_METRIC.firstNumbersSeconds, 'count'),
        ).toEqual([]);
        expect(await metricRows(KPI_METRIC.jobSeconds, 'count')).toHaveLength(
            1,
        );
    });

    it('автообновление дайджеста — только счётчик: человек его не ждёт', async () => {
        await trackKpiJob(KPI_JOB.digestAuto, jobOf(), run => {
            run.done(KPI_SOURCE.store);
            return Promise.resolve();
        });
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            { job: 'digest_auto', outcome: 'ok', domain: DOMAIN, value: 1 },
        ]);
        expect(await metricRows(KPI_METRIC.jobSeconds, 'count')).toEqual([]);
        expect(
            await metricRows(KPI_METRIC.firstNumbersSeconds, 'count'),
        ).toEqual([]);
    });

    it('вернулась без итога — superseded, время не пишется', async () => {
        await trackKpiJob(KPI_JOB.report, jobOf(), () => Promise.resolve());
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            expect.objectContaining({ outcome: 'superseded', value: 1 }),
        ]);
        expect(await metricRows(KPI_METRIC.jobSeconds, 'count')).toEqual([]);
    });

    it('упала — failed, исключение летит дальше', async () => {
        const error = new Error('Битрикс не ответил');
        await expect(
            trackKpiJob(KPI_JOB.report, jobOf(), () => Promise.reject(error)),
        ).rejects.toBe(error);
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            expect.objectContaining({ outcome: 'failed', value: 1 }),
        ]);
    });

    it('сбой после ушедшего итога исход не меняет', async () => {
        await expect(
            trackKpiJob(KPI_JOB.report, jobOf(), run => {
                run.done(KPI_SOURCE.store);
                return Promise.reject(new Error('сверка'));
            }),
        ).rejects.toThrow('сверка');
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            expect.objectContaining({ outcome: 'ok', value: 1 }),
        ]);
    });

    it('упавшая задача чужого домена места среди порталов не занимает', async () => {
        const failing = () =>
            trackKpiJob(KPI_JOB.report, jobOf('typo.bitrix24.ru'), () =>
                Promise.reject(new Error('Portal not found')),
            ).catch(() => undefined);
        await failing();
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            { job: 'report', outcome: 'failed', domain: 'other', value: 1 },
        ]);
    });

    it('сбой метрик работу не роняет', async () => {
        breakMetric(KPI_METRIC.jobsTotal);
        breakMetric(KPI_METRIC.jobSeconds);
        breakMetric(KPI_METRIC.firstNumbersSeconds);
        await expect(
            trackKpiJob(KPI_JOB.report, jobOf(), run => {
                run.firstNumbers();
                run.done(KPI_SOURCE.store);
                return Promise.resolve();
            }),
        ).resolves.toBeUndefined();
    });

    it('у задачи нет отметок времени — первых цифр нет, расчёт посчитан', async () => {
        await trackKpiJob(KPI_JOB.report, { data: { domain: DOMAIN } }, run => {
            run.done(KPI_SOURCE.store);
            return Promise.resolve();
        });
        expect(
            await metricRows(KPI_METRIC.firstNumbersSeconds, 'count'),
        ).toEqual([]);
        expect(await metricRows(KPI_METRIC.jobSeconds, 'count')).toHaveLength(
            1,
        );
    });
});
