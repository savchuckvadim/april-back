/**
 * Пауза между записями одного разговора: сколько секунд прошло между концом
 * предыдущей записи и началом следующей, и она же в минутах для текстов.
 *
 * Чистые функции: без DI, Bitrix и Prisma.
 */
import {
    CONVERSATION_MS_PER_SEC,
    CONVERSATION_SEC_PER_MINUTE,
    CONVERSATION_SEC_PRECISION,
} from './conversation.const';

/** Секунды с точностью до сотых. */
export const roundConversationSec = (value: number): number =>
    Math.round(value * CONVERSATION_SEC_PRECISION) / CONVERSATION_SEC_PRECISION;

/** Время даты в миллисекундах; нет даты или «Invalid Date» — null. */
export function conversationTimeMs(date: Date | null): number | null {
    if (!(date instanceof Date)) return null;
    const time = date.getTime();

    return Number.isFinite(time) ? time : null;
}

/**
 * Секунды между концом предыдущей записи (начало + длительность) и началом
 * следующей. Отрицательное число — записи наложились по времени. Нет одной
 * из дат — null.
 */
export function conversationGapSec(
    previousStartedAt: Date | null,
    previousDurationSec: number,
    nextStartedAt: Date | null,
): number | null {
    const previousStart = conversationTimeMs(previousStartedAt);
    const nextStart = conversationTimeMs(nextStartedAt);
    if (previousStart === null || nextStart === null) return null;
    const previousEnd =
        previousStart + previousDurationSec * CONVERSATION_MS_PER_SEC;

    return roundConversationSec(
        (nextStart - previousEnd) / CONVERSATION_MS_PER_SEC,
    );
}

/**
 * Пауза в минутах для текстов: null — пауза неизвестна, 0 — меньше минуты,
 * иначе минуты, округлённые вверх (ровно минута — 1).
 */
export function conversationGapMinutes(gapSec: number | null): number | null {
    if (gapSec === null || !Number.isFinite(gapSec)) return null;
    if (gapSec < CONVERSATION_SEC_PER_MINUTE) return 0;

    return Math.ceil(gapSec / CONVERSATION_SEC_PER_MINUTE);
}
