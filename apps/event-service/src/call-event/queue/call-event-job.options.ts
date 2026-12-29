import type { JobOptions } from 'bull';

/**
 * Отчёт менеджера обязан дойти: сбой Битрикса повторяем через минуту и
 * через две. Готовые задания живут сутки, упавшие — неделю: по ним видно,
 * какой отчёт потерян и что в нём было. Столько же помнится номер отправки.
 */
export const CALL_EVENT_JOB_OPTIONS: Omit<JobOptions, 'jobId'> = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 60_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 5_000 },
    removeOnFail: { age: 7 * 24 * 60 * 60 },
};
