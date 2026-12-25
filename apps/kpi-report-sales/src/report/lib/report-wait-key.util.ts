import type { Job } from 'bull';
import type { ReportWaitKey } from '../services/report-waiters.store';

/** Чей результат ждут сокеты: пространство кэша, портал, ключ результата. */
export const reportWaitKeyOf = (
    job: Pick<Job<{ domain: string; resultKey: string }>, 'data'>,
    app: string,
): ReportWaitKey => ({
    app,
    domain: job.data.domain,
    resultKey: job.data.resultKey,
});
