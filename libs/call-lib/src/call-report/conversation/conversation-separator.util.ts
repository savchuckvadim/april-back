/**
 * Строка-разделитель между записями в склеенной расшифровке. Без метки
 * времени — её нельзя принять за реплику.
 *
 * Чистая функция: без DI, Bitrix и Prisma.
 */
import {
    CONVERSATION_SEPARATOR_UNDER_MINUTE,
    CONVERSATION_SEPARATOR_UNKNOWN_GAP,
} from './conversation.const';
import { conversationGapMinutes } from './conversation-gap.util';

/**
 * Разделитель по паузе между записями: минуты вверх, меньше минуты — особая
 * фраза, пауза неизвестна — фраза без числа.
 */
export function buildConversationSeparator(gapSec: number | null): string {
    const minutes = conversationGapMinutes(gapSec);
    if (minutes === null) return CONVERSATION_SEPARATOR_UNKNOWN_GAP;
    if (minutes === 0) return CONVERSATION_SEPARATOR_UNDER_MINUTE;

    return `— связь прервалась; следующая запись началась через ${minutes} мин —`;
}
