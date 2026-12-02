import type { Logger } from '@nestjs/common';
import { earlyRecordsOf, idsOf } from './conversation-early.util';
import type { ConversationRecordMarker } from './conversation-record-marker';
import type { ConversationResolution } from './conversation-source.types';

/**
 * Ранняя запись найденного разговора уже входит в другой действующий
 * разговор (её главная не из этого состава, то есть это не рост того же
 * разговора): молча перепомечать её нельзя — вызывающий разбирает запись
 * отдельно, в журнал предупреждение. Не `@Injectable`: пометки читает
 * ConversationRecordMarker вызывающего.
 */
export async function isClaimedElsewhere(
    marker: Pick<ConversationRecordMarker, 'foreignMarksOf'>,
    logger: Pick<Logger, 'warn'>,
    domain: string,
    resolution: ConversationResolution,
): Promise<boolean> {
    const ids = idsOf(resolution);
    const foreign = await marker.foreignMarksOf(
        earlyRecordsOf(resolution).map(item => item.row),
        ids,
    );
    if (foreign.length === 0) return false;
    const claimed = foreign
        .map(
            item =>
                `${item.transcriptionId} (главная ${item.mainTranscriptionId})`,
        )
        .join(', ');
    logger.warn(
        `Разговор из нескольких записей (${domain}): записи ${claimed} уже входят в другой разговор — состав ${ids.join(', ')} не склеивается, запись разбирается отдельно`,
    );

    return true;
}
