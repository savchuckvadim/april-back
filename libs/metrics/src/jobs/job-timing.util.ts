/** Поля задачи Bull, по которым считается время. */
export interface JobTimes {
    /** Когда поставлена, мс. */
    timestamp?: number;
    /** Когда воркер взял текущую попытку, мс. */
    processedOn?: number | null;
    /** Когда закончилась, мс; у попытки, ушедшей на повтор, — пусто. */
    finishedOn?: number | null;
    /** Сколько попыток уже закончилось. */
    attemptsMade?: number;
    opts?: { delay?: number };
}

const secondsBetween = (
    from: number | null | undefined,
    to: number | null | undefined,
): number | null => (from && to ? Math.max(0, to - from) / 1000 : null);

/** Когда задачу можно было взять: постановка плюс заданная отсрочка. */
const readyAt = (job: JobTimes): number | null =>
    job.timestamp ? job.timestamp + (job.opts?.delay ?? 0) : null;

/**
 * Сколько задача ждала воркера, с. Только первая попытка: у повтора в
 * промежутке сидят прошлая попытка и пауза — это не ожидание в очереди.
 */
export const jobWaitSeconds = (job: JobTimes): number | null =>
    job.attemptsMade ? null : secondsBetween(readyAt(job), job.processedOn);

/** Сколько шла попытка, с (без ожидания в очереди). */
export const jobRunSeconds = (
    job: JobTimes,
    now: number = Date.now(),
): number | null => secondsBetween(job.processedOn, job.finishedOn ?? now);

/** Сколько прошло с постановки, с: ожидание, все попытки и паузы вместе. */
export const jobAgeSeconds = (
    job: JobTimes,
    now: number = Date.now(),
): number | null => secondsBetween(readyAt(job), now);
