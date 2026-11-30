import { CALL_HISTORY_LIMIT } from './call-context-history.const';
import type { CallPassportHistoryItem } from './call-context-history.types';

/**
 * История прошлых звонков паспорта для главной записи разговора из
 * нескольких записей. Паспорт собирается и кэшируется раньше, чем ранние
 * записи разговора получают пометку (её ставит запись разбора главной
 * записи), поэтому в историю они попадают как «прошлые звонки», и модель
 * сверяет разговор с самим собой. Здесь записи своего разговора убираются
 * из истории, а место добирается из запаса паспорта. Чистые функции без
 * DI, Bitrix и Prisma.
 */

/** Части паспорта, которые затрагивает отсев: история и запас. */
export interface PassportHistoryParts {
    history: CallPassportHistoryItem[];
    /** Нет в паспорте из кэша, положенном до появления поля. */
    historyReserve?: CallPassportHistoryItem[];
}

/** Записи разговора: достаточно номеров расшифровок. */
export interface ConversationRecordsLike {
    records: readonly { transcriptionId: number }[];
}

/** Номера расшифровок записей разговора — в виде строк, как у истории. */
export function conversationTranscriptionIds(
    conversation: ConversationRecordsLike,
): string[] {
    return conversation.records.map(record => String(record.transcriptionId));
}

/**
 * Паспорт без записей своего разговора: звонки с номерами расшифровок
 * разговора убираются из истории, и она добирается из запаса до
 * {@link CALL_HISTORY_LIMIT}. Разговора нет, убирать нечего (в том числе у
 * паспорта из кэша без номеров) — тот же объект паспорта.
 */
export function passportWithoutConversationRecords<
    P extends PassportHistoryParts,
>(passport: P, conversation: ConversationRecordsLike | null | undefined): P {
    if (!conversation || !Array.isArray(passport.history)) return passport;
    const own = new Set(conversationTranscriptionIds(conversation));
    const isOwn = (item: CallPassportHistoryItem): boolean =>
        item.transcriptionId !== undefined && own.has(item.transcriptionId);
    if (!passport.history.some(isOwn)) return passport;

    const kept = passport.history.filter(item => !isOwn(item));
    const reserve = (passport.historyReserve ?? []).filter(
        item => !isOwn(item),
    );
    const missing = Math.max(CALL_HISTORY_LIMIT - kept.length, 0);

    return {
        ...passport,
        history: [...kept, ...reserve.slice(0, missing)],
        historyReserve: reserve.slice(missing),
    };
}
