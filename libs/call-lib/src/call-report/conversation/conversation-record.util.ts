/**
 * Чтение блоков склейки из `user_result` (JSON в таблице `ais`): форма там
 * может быть любой, поэтому функции принимают unknown, отбрасывают всё
 * некорректное и не бросают исключений.
 *
 * Чистые функции: без DI, Bitrix и Prisma.
 */
import type {
    ConversationBlock,
    ConversationRecordPlacement,
    ConversationRecordResult,
} from './conversation.types';

/** Сколько корректных записей нужно, чтобы блок считался разговором. */
const MIN_BLOCK_RECORDS = 2;

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);

/** Место записи из JSON; любое несоответствие формы — null. */
function readPlacement(raw: unknown): ConversationRecordPlacement | null {
    if (!isRecord(raw)) return null;
    const {
        order,
        transcriptionId,
        activityId,
        offsetSec,
        durationSec,
        gapSec,
    } = raw;
    if (
        !isNumber(order) ||
        !isNumber(transcriptionId) ||
        !isNumber(offsetSec) ||
        !isNumber(durationSec) ||
        (activityId !== null && typeof activityId !== 'string') ||
        (gapSec !== null && !isNumber(gapSec))
    ) {
        return null;
    }

    return {
        order,
        transcriptionId,
        activityId,
        offsetSec,
        durationSec,
        gapSec,
    };
}

/**
 * Блок разговора из `user_result` разбора главной записи
 * (`conversation.records`): корректные записи по порядку; меньше двух — null.
 */
export function readConversationBlock(
    userResult: unknown,
): ConversationBlock | null {
    if (!isRecord(userResult) || !isRecord(userResult.conversation)) {
        return null;
    }
    const raw = userResult.conversation.records;
    if (!Array.isArray(raw)) return null;
    const records = raw
        .map(readPlacement)
        .filter(
            (record): record is ConversationRecordPlacement => record !== null,
        )
        .sort((left, right) => left.order - right.order);

    return records.length >= MIN_BLOCK_RECORDS ? { records } : null;
}

/**
 * Пометка ранней записи из `user_result` записи CONVERSATION_RECORD_TYPE:
 * у какой записи хранится разбор и каким по счёту эта запись идёт в
 * разговоре. Иная форма — null.
 */
export function readConversationRecordResult(
    userResult: unknown,
): ConversationRecordResult | null {
    if (!isRecord(userResult)) return null;
    const { mainTranscriptionId, order, cardNoted } = userResult;
    if (!isNumber(mainTranscriptionId) || !isNumber(order)) return null;

    return cardNoted === true
        ? { mainTranscriptionId, order, cardNoted }
        : { mainTranscriptionId, order };
}
