import {
    activeConversationMarker,
    AGENT_ANALYSIS_TYPE,
    CONVERSATION_RECORD_TYPE,
    pickActiveAnalysis,
    type AiEntityDto,
    type ConversationRecordResult,
} from '@lib/call-lib';

/**
 * Карточка «AI-анализ звонков» ранней записи разговора и то, что в её
 * таймлайн ещё надо записать. Чистые функции: без DI, Bitrix и Prisma.
 */

/** Запись в таймлайн карточки, которой ещё нет: чья карточка и какая пометка. */
export interface PendingCardNote {
    /** Номер карточки ранней записи. */
    itemId: number;
    /** Запись-пометка `ais`: в ней после записи в таймлайн ставится `cardNoted`. */
    markerId: string;
    /** Содержимое пометки. */
    mark: ConversationRecordResult;
}

/**
 * Номер карточки ранней записи: `report_item_id` её последнего разбора
 * (действующего или снятого пометкой ранней записи — карточка от этого не
 * пропадает). Карточки нет — null.
 */
export function cardItemIdOf(records: readonly AiEntityDto[]): number | null {
    let latest: AiEntityDto | null = null;
    for (const record of records) {
        if (
            record.type === AGENT_ANALYSIS_TYPE &&
            record.report_item_id &&
            (latest === null || Number(record.id) > Number(latest.id))
        ) {
            latest = record;
        }
    }
    const itemId = latest === null ? NaN : Number(latest.report_item_id);

    return Number.isInteger(itemId) && itemId > 0 ? itemId : null;
}

/**
 * Что записать в таймлайн ранней записи по её записям `ais`: у записи есть
 * действующая читаемая пометка, карточка и запись в таймлайн ещё не делалась
 * (`cardNoted` не стоит). Иначе — null.
 */
export function pendingCardNoteOf(
    records: readonly AiEntityDto[],
): PendingCardNote | null {
    const marker = pickActiveAnalysis(records, CONVERSATION_RECORD_TYPE);
    const mark = activeConversationMarker(records);
    const itemId = cardItemIdOf(records);
    if (marker === null || mark === null || itemId === null) return null;

    return mark.cardNoted === true
        ? null
        : { itemId, markerId: marker.id, mark };
}
