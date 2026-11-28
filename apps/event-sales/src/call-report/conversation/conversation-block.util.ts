import type {
    ConversationBlock,
    ConversationRecordPlacement,
} from '@lib/call-lib';
import type { ConversationResolution } from './conversation-source.types';

/**
 * Состав разговора из нескольких записей в виде, в котором он хранится в
 * разборе главной записи (`user_result.conversation`). Чистые функции: без
 * DI, Bitrix и Prisma.
 */

/** Места записей разговора на склеенной оси времени по порядку. */
export function placementsOf(
    resolution: ConversationResolution,
): ConversationRecordPlacement[] {
    return resolution.source.conversation?.records ?? [];
}

/**
 * Блок для `user_result.conversation`: копия мест записей, чтобы дальнейшие
 * правки разбора не задевали склейку. Склейки нет — null.
 */
export function conversationBlockOf(
    resolution: ConversationResolution,
): ConversationBlock | null {
    const records = placementsOf(resolution);

    return records.length === 0
        ? null
        : { records: records.map(record => ({ ...record })) };
}

/**
 * Один и тот же разговор: те же записи в том же порядке. Разбор той же
 * главной записи по тому же составу — повтор задания, новая запись не нужна;
 * состав другой (одиночный разбор, разговор вырос) — разбор заменяется.
 */
export function sameConversationRecords(
    left: ConversationBlock | null,
    right: ConversationBlock | null,
): boolean {
    if (left === null || right === null) return left === right;
    if (left.records.length !== right.records.length) return false;

    return left.records.every(
        (record, index) =>
            record.transcriptionId === right.records[index].transcriptionId,
    );
}
