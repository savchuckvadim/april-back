/** Чем закончилась задача или её попытка. */
export const JOB_OUTCOME = {
    ok: 'ok',
    failed: 'failed',
    /** Остановлена: её результат уже не нужен («Пересчитать» новее). */
    superseded: 'superseded',
} as const;
export type JobOutcome = (typeof JOB_OUTCOME)[keyof typeof JOB_OUTCOME];
