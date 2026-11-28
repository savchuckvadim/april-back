import {
    CONVERSATION_RECORD_TYPE,
    pickActiveAnalysis,
    readConversationRecordResult,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { CALL_HISTORY_LIMIT } from './call-context-history.const';
import type { CallPassportHistoryItem } from './call-context-history.types';
import {
    readCallHistoryResult,
    type HistoryAiRecord,
} from './call-context-history-result.util';

/**
 * История прошлых звонков паспорта: отсев и сборка. Чистые функции без DI,
 * Bitrix и Prisma — запросы к хранилищу делает построитель паспорта.
 */

/** Прошлая расшифровка из хранилища — только то, что нужно истории. */
export type HistoryRow = Pick<
    TranscriptionPipelineView,
    'id' | 'callStartedAt'
>;

/**
 * Запись — ранняя в разговоре из нескольких записей: у неё действующая
 * пометка CONVERSATION_RECORD_TYPE с читаемым `user_result`. Её содержание
 * уже учтено в разборе главной записи разговора (текущего звонка или более
 * раннего разговора, который попадёт в историю сам), поэтому в историю она
 * не идёт.
 */
export function isEarlyConversationRecord(
    records: readonly HistoryAiRecord[],
): boolean {
    const marker = pickActiveAnalysis(records, CONVERSATION_RECORD_TYPE);

    return (
        marker !== null &&
        readConversationRecordResult(marker.user_result) !== null
    );
}

/** Записи ais по расшифровкам (ключ — id расшифровки). */
function groupByTranscription(
    records: readonly HistoryAiRecord[],
): Map<string, HistoryAiRecord[]> {
    const grouped = new Map<string, HistoryAiRecord[]>();
    for (const record of records) {
        if (!record.transcription_id) continue;
        const key = String(record.transcription_id);
        grouped.set(key, [...(grouped.get(key) ?? []), record]);
    }

    return grouped;
}

/**
 * История паспорта: из прошлых расшифровок (новые первыми) отсеиваются
 * ранние записи разговоров, остаются первые {@link CALL_HISTORY_LIMIT} —
 * самые свежие; у каждой — итог из её разбора (резюме, исход, шаг).
 */
export function buildCallHistory(
    previous: readonly HistoryRow[],
    records: readonly HistoryAiRecord[],
): CallPassportHistoryItem[] {
    const byTranscription = groupByTranscription(records);
    const history: CallPassportHistoryItem[] = [];
    for (const row of previous) {
        if (history.length >= CALL_HISTORY_LIMIT) break;
        const own = byTranscription.get(row.id) ?? [];
        if (isEarlyConversationRecord(own)) continue;
        history.push({
            startedAt: row.callStartedAt
                ? new Date(row.callStartedAt).toISOString()
                : null,
            ...readCallHistoryResult(own),
        });
    }

    return history;
}
