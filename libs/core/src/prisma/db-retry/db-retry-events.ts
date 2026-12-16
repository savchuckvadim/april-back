import { DbOutageSummary } from './db-outage-window';

/** События для журнала: начало сбоя, восстановление, исчерпанное ожидание. */
export interface DbRetryEvents {
    outageStarted(error: unknown): void;
    recovered(summary: DbOutageSummary): void;
    exhausted(maxWaitMs: number): void;
}
