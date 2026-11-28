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

/** История паспорта и запас: следующие прошлые звонки той же выборки. */
export interface CallHistoryParts {
    /** До {@link CALL_HISTORY_LIMIT} самых свежих звонков — для промпта. */
    history: CallPassportHistoryItem[];
    /**
     * Остальные звонки выборки без ранних записей разговоров, новые первыми.
     * В промпт не идут: из них история добирается, когда из неё убирают
     * записи разговора текущего звонка (call-context-history-conversation.util).
     */
    reserve: CallPassportHistoryItem[];
}

/**
 * История паспорта: из прошлых расшифровок (новые первыми) отсеиваются
 * ранние записи разговоров; первые {@link CALL_HISTORY_LIMIT} — самые
 * свежие — идут в историю, остальные — в запас. У каждого звонка — итог из
 * его разбора (резюме, исход, шаг) и номер расшифровки.
 */
export function buildCallHistoryParts(
    previous: readonly HistoryRow[],
    records: readonly HistoryAiRecord[],
): CallHistoryParts {
    const byTranscription = groupByTranscription(records);
    const history: CallPassportHistoryItem[] = [];
    const reserve: CallPassportHistoryItem[] = [];
    for (const row of previous) {
        const own = byTranscription.get(row.id) ?? [];
        if (isEarlyConversationRecord(own)) continue;
        const item: CallPassportHistoryItem = {
            transcriptionId: row.id,
            startedAt: row.callStartedAt
                ? new Date(row.callStartedAt).toISOString()
                : null,
            ...readCallHistoryResult(own),
        };
        (history.length < CALL_HISTORY_LIMIT ? history : reserve).push(item);
    }

    return { history, reserve };
}

/** История паспорта без запаса — первые {@link CALL_HISTORY_LIMIT} звонков. */
export function buildCallHistory(
    previous: readonly HistoryRow[],
    records: readonly HistoryAiRecord[],
): CallPassportHistoryItem[] {
    return buildCallHistoryParts(previous, records).history;
}
