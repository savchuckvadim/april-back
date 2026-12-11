/**
 * Payload Bull-задачи записи и отката (внутренний контракт ручка → воркер,
 * валидаторы не нужны).
 */
export interface DataImportWriteJobData {
    domain: string;
    importId: string;
    /** Номер запуска: устаревшая перекладка, проснувшись, ничего не делает. */
    runId: string;
    requesterUserId: string;
    socketId?: string;
    /** Сколько раз задача перекладывалась из-за занятого места портала. */
    slotRetries?: number;
}

/** Продлить место портала и замок загрузки; false — потеряны. */
export type DataImportSlotRenew = () => Promise<boolean>;
