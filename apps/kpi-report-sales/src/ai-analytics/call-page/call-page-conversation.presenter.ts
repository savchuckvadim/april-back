/**
 * Состав разговора из нескольких записей в ответ страницы. Чистая функция.
 */
import type { CallPageConversationSource } from './call-page-conversation.types';
import type { CallPageConversationDto } from './dto/call-page-conversation.dto';

export function presentConversation(
    conversation: CallPageConversationSource,
): CallPageConversationDto {
    return {
        openedRecord: conversation.openedRecord,
        records: conversation.records.map(record => ({
            order: record.placement.order,
            startedAt: record.startedAt?.toISOString() ?? null,
            durationSec: record.placement.durationSec,
            offsetSec: record.placement.offsetSec,
            gapSec: record.placement.gapSec,
            hasAudio: record.hasAudio,
        })),
    };
}
