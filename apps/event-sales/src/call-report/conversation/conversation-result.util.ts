import type { CallReportPipelineResult } from '../use-cases/call-report-pipeline.use-case';

/**
 * Результат стадии ANALYZE для ранней записи разговора из нескольких
 * записей: остановка до классификации (признак `conversationRecord`, как
 * `irrelevant` и `shortCall` у гейтов), ничего не посчитано и не сохранено.
 * Чистая функция: без DI, Bitrix и Prisma.
 */
export function conversationRecordResult(
    transcriptionId: string,
    provider: string,
    mainTranscriptionId: string,
): CallReportPipelineResult {
    return {
        transcriptionId,
        provider,
        resumeSaved: false,
        recomendationSaved: false,
        callType: null,
        conversationRecord: { mainTranscriptionId },
    };
}
