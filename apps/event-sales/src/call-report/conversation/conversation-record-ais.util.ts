import {
    CONVERSATION_RECORD_TYPE,
    type AiService,
    type ConversationRecordResult,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import {
    CONVERSATION_RECORD_APP,
    CONVERSATION_RECORD_PROVIDER,
    CONVERSATION_RECORD_STATUS,
} from './conversation-analysis.const';

/**
 * Запись `ais` типа CONVERSATION_RECORD_TYPE: пометка ранней записи
 * разговора из нескольких записей («её разбор у главной записи»). Поля
 * привязки — как у записей разбора этой расшифровки. Чистая функция: без
 * DI, Bitrix и Prisma.
 */

/** Число из строки таблицы (id менеджера, сущности); не число — undefined. */
function numberOf(raw: string | null): number | undefined {
    if (raw === null || !/^\d+$/.test(raw.trim())) return undefined;

    return Number(raw.trim());
}

/** Запись-пометка ранней записи `row`: разбор у `mainTranscriptionId`, запись идёт `order`-й. */
export function buildConversationRecordRecord(
    row: TranscriptionPipelineView,
    mainTranscriptionId: number,
    order: number,
): Parameters<AiService['create']>[0] {
    const result: ConversationRecordResult = { mainTranscriptionId, order };

    return {
        provider: CONVERSATION_RECORD_PROVIDER,
        model: CONVERSATION_RECORD_PROVIDER,
        type: CONVERSATION_RECORD_TYPE,
        status: CONVERSATION_RECORD_STATUS,
        user_result: { ...result },
        activity_id: row.activityId ?? undefined,
        entity_type: row.entityType ?? undefined,
        entity_id: numberOf(row.entityId),
        user_id: numberOf(row.userId),
        domain: row.domain ?? undefined,
        app: CONVERSATION_RECORD_APP,
        transcription_id: row.id,
    };
}
