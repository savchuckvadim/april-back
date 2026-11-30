/**
 * Пометка ранней записи разговора среди записей `ais` расшифровки: читатели,
 * которым надо знать «разбор этой записи у главной» (самолечение, внешний
 * агент, пометка и снятие пометки). Действующая пометка — запись типа
 * CONVERSATION_RECORD_TYPE не в статусе `superseded` с читаемым содержимым.
 *
 * Чистые функции: без DI, Bitrix и Prisma.
 */
import { CONVERSATION_RECORD_TYPE } from '../../ai/ai-record-types.const';
import {
    activeAnalysisByTranscription,
    pickActiveAnalysis,
    type AiActiveRecordView,
} from '../../ai/lib/ai-active-record.util';
import { readConversationRecordResult } from './conversation-record.util';
import type { ConversationRecordResult } from './conversation.types';

/** Запись `ais` в объёме, нужном чтению пометки. */
export type ConversationMarkerRecordView = AiActiveRecordView & {
    user_result?: unknown;
};

/**
 * Содержимое действующей пометки среди записей ОДНОЙ расшифровки; пометки
 * нет, она снята или не читается — null.
 */
export function activeConversationMarker(
    records: readonly ConversationMarkerRecordView[],
): ConversationRecordResult | null {
    const marker = pickActiveAnalysis(records, CONVERSATION_RECORD_TYPE);

    return marker === null
        ? null
        : readConversationRecordResult(marker.user_result);
}

/** Запись расшифровки помечена ранней записью разговора (есть действующая пометка). */
export function isConversationEarlyRecord(
    records: readonly ConversationMarkerRecordView[],
): boolean {
    return activeConversationMarker(records) !== null;
}

/**
 * Номера расшифровок с действующей пометкой ранней записи среди записей
 * НЕСКОЛЬКИХ расшифровок.
 */
export function conversationMarkedIds(
    records: readonly ConversationMarkerRecordView[],
): Set<string> {
    const marked = new Set<string>();
    const markers = activeAnalysisByTranscription(
        records,
        CONVERSATION_RECORD_TYPE,
    );
    for (const [transcriptionId, marker] of markers) {
        if (readConversationRecordResult(marker.user_result) !== null) {
            marked.add(transcriptionId);
        }
    }

    return marked;
}
