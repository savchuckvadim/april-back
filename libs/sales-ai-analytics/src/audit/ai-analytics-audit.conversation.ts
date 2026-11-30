/**
 * Разговор из нескольких записей в аудите: ранняя запись не звонок (она в
 * выборку аудита не идёт), а у главной записи длительность — весь разговор.
 * Чистые функции поверх записей `ais` одной транскрипции (по типам).
 */
import { CONVERSATION_RECORD_TYPE } from '@lib/call-lib/ai/ai-record-types.const';
import { conversationTotalDurationSec } from '@lib/call-lib/call-report-analytics/lib/analytics-lite-conversation.mapper';
import {
    readConversationBlock,
    readConversationRecordResult,
} from '@lib/call-lib/call-report/conversation/conversation-record.util';
import type { AuditAiRow } from './ai-analytics-audit.load';

/**
 * Запись — ранняя запись разговора: у неё есть действующая читаемая
 * пометка, ведущая на ДРУГУЮ запись (пометка на саму себя — порча данных,
 * звонок не теряем).
 */
export function isEarlyConversationRecord(
    transcriptionId: string,
    byType: ReadonlyMap<string, AuditAiRow> | undefined,
): boolean {
    const marker = byType?.get(CONVERSATION_RECORD_TYPE);
    if (marker === undefined) return false;
    const mark = readConversationRecordResult(marker.userResult);
    return (
        mark !== null && String(mark.mainTranscriptionId) !== transcriptionId
    );
}

/**
 * Длительность всего разговора по блоку в разборе главной записи; блока
 * нет или он нечитаем — null (берётся длительность самой записи).
 */
export function conversationDurationSec(
    analysis: AuditAiRow | undefined,
): number | null {
    const block = readConversationBlock(analysis?.userResult);
    return block === null ? null : conversationTotalDurationSec(block);
}
