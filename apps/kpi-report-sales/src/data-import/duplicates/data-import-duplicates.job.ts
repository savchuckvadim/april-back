/**
 * Payload Bull-задачи проверки дублей (внутренний контракт ручка → воркер,
 * валидаторы не нужны).
 */
export interface DataImportDuplicatesJobData {
    domain: string;
    importId: string;
    /**
     * Номер запуска: перезапуск выдаёт новый, и отложенная перекладка
     * прошлого запуска, проснувшись, видит чужой номер и ничего не делает.
     */
    runId: string;
    requesterUserId: string;
    socketId?: string;
    /** Сколько раз задача перекладывалась из-за занятого слота портала. */
    slotRetries?: number;
}
