import type { ConversationBlock, TranscriptSegment } from '@lib/call-lib';
import { conversationBlockOf } from '../conversation-block.util';
import type { RestoredConversation } from '../conversation-restore.util';
import { makeResolution } from './conversation-analysis.fixture';
import { at, makeRow } from './conversation-source.fixture';

/**
 * Подставки для повторных разборов разговора из нескольких записей (догон,
 * переразбор, предпросмотр, перепроверка, дописывание карточек, догон
 * признаков): две записи по минуте, у первой есть уникальная реплика на 30-й
 * секунде. На общей оси первая запись начинается с 0, вторая — с 60-й секунды.
 */

/** Реплика только в первой записи (слова не повторяются во второй). */
export const FIRST_QUOTE = 'Налоговая отчётность поменялась в январе';

/** Реплика только во второй записи. */
export const SECOND_QUOTE = 'Стоимость комплекта составит девяносто тысяч';

const segmentsOf = (quote: string): TranscriptSegment[] => [
    { startSec: 0, endSec: 20, speaker: 'manager', text: 'Здравствуйте' },
    { startSec: 30, endSec: 50, speaker: 'client', text: quote },
];

/** Записи разговора: номера 1 и 2, у каждой сегменты, 60 секунд. */
export function quoteRows() {
    return [
        makeRow(1, {
            activityId: '501',
            callStartedAt: at(0),
            durationSec: '60',
            segments: segmentsOf(FIRST_QUOTE),
        }),
        makeRow(2, {
            activityId: '502',
            callStartedAt: at(120),
            durationSec: '60',
            segments: segmentsOf(SECOND_QUOTE),
        }),
    ];
}

/** Состав и источник разговора, как их отдаёт восстановление по сохранённому составу. */
export function restoredConversation(): RestoredConversation {
    const resolution = makeResolution(quoteRows());
    const block: ConversationBlock | null = conversationBlockOf(resolution);
    if (block === null) throw new Error('в фикстуре нет состава разговора');

    return { block, source: resolution.source };
}

/** Разбор модели с местом из ПЕРВОЙ записи: цитата и секунда на общей оси. */
export function dtoWithFirstRecordQuote() {
    return {
        callType: 'cold',
        score: 70,
        sections: [{ section: 'GREETING' }, { section: 'CLOSING' }],
        needItems: [{ need: 'Налоги', quote: FIRST_QUOTE, startSec: 30 }],
        incompleteParts: [],
    };
}
