/**
 * Опции задания стадии ANALYZE очереди CALL_REPORT: ретраи как у
 * транскрибации (две попытки, пауза минута) и необязательный таймаут из env
 * CALL_REPORT_JOB_TIMEOUT_MS. Общие для постановки стадии вслед за
 * транскрибацией (процессор) и для постановки разбора главной записи
 * разговора из нескольких записей (conversation-analysis.service).
 */

/** Опции задания стадии анализа (ретраи как у транскрибации). */
export const ANALYZE_JOB_OPTS = {
    attempts: 2,
    backoff: { type: 'fixed', delay: 60_000 },
    removeOnComplete: true,
    removeOnFail: true,
};

/** Опции задания стадии анализа вместе с таймаутом из env (если он задан). */
export function analyzeJobOptions(): typeof ANALYZE_JOB_OPTS & {
    timeout?: number;
} {
    const timeoutMs = Number.parseInt(
        process.env.CALL_REPORT_JOB_TIMEOUT_MS ?? '',
        10,
    );
    return {
        ...ANALYZE_JOB_OPTS,
        ...(Number.isFinite(timeoutMs) && timeoutMs > 0
            ? { timeout: timeoutMs }
            : {}),
    };
}
