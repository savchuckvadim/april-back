import type { Logger } from '@nestjs/common';
import { isTranscribedRow, stitchConversation } from '@lib/call-lib';
import { CONVERSATION_MAX_RECORDS } from './conversation.const';
import type { ConversationRowReader } from './conversation-row-reader';
import { isUsableRow } from './conversation-rows.util';
import { CONVERSATION_MIN_RECORDS } from './conversation-service.const';
import type { ConversationResolution } from './conversation-source.types';
import {
    conversationSourceOf,
    recordSourceOf,
} from './conversation-source.util';

/**
 * Разговор по известному составу — без поиска соседних записей и без обращения
 * к модели: состав подтверждён раньше (его положила в задание разбора главной
 * ранняя запись), здесь он только читается из базы и склеивается.
 */

/** Номера записей годятся для разговора: число записей в пределах и номера целые, без повторов. */
function isPlausibleComposition(recordIds: readonly number[]): boolean {
    return (
        recordIds.length >= CONVERSATION_MIN_RECORDS &&
        recordIds.length <= CONVERSATION_MAX_RECORDS &&
        recordIds.every(id => Number.isInteger(id) && id > 0) &&
        new Set(recordIds).size === recordIds.length
    );
}

/**
 * Разговор из записей `recordIds` (по порядку, последняя — главная). Что-то не
 * так — `null`: число записей не от двух до предела, запись не нашлась, чужого
 * портала, не готова или пуста, сбой хранилища (в журнал); вызывающий разбирает
 * обычным путём.
 */
export async function resolveKnownConversation(
    reader: ConversationRowReader,
    logger: Logger,
    domain: string,
    recordIds: readonly number[],
): Promise<ConversationResolution | null> {
    if (!isPlausibleComposition(recordIds)) return null;
    try {
        const rows = await Promise.all(recordIds.map(id => reader.read(id)));
        const usable = rows.flatMap(row =>
            row !== null &&
            row.domain === domain &&
            isTranscribedRow(row) &&
            isUsableRow(row)
                ? [row]
                : [],
        );
        if (usable.length < rows.length) return null;
        const stitched = stitchConversation(usable.map(recordSourceOf));

        return {
            rows: usable,
            mainId: recordIds[recordIds.length - 1],
            anchorIsMain: true,
            source: conversationSourceOf(stitched),
            completions: [],
        };
    } catch (error) {
        logger.warn(
            `Разговор из нескольких записей (${domain}): состав ${recordIds.join(', ')} не прочитан, разбор пойдёт обычным путём: ${(error as Error).message}`,
        );

        return null;
    }
}
