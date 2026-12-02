import { CONVERSATION_SEC_PER_MINUTE } from '@lib/call-lib';
import type { Logger } from '@nestjs/common';
import {
    CALL_CONVERSATION_MODES,
    CALL_CONVERSATION_MODE_DEFAULT,
    CALL_CONVERSATION_SETTING_KEYS,
    LLM_INTEGER_SETTING_RULES,
    integerSettingValue,
    type CallConversationMode,
    type VendorSettingsReader,
} from '@lib/vendor-settings';
import { isOneOf } from '../long-call/long-call-parse.util';

/**
 * Две настройки склейки записей из «Настроек приложения» (группа «шлюз
 * модели»): режим и окно между записями. Здесь — разбор прочитанных
 * значений и чтение одним обращением; читатель (админка и env) даёт
 * ConversationSourceService.
 */

const WINDOW_RULE = LLM_INTEGER_SETTING_RULES.CALL_CONVERSATION_WINDOW_MIN;

/** Действующие настройки склейки записей. */
export interface ConversationSettings {
    /** `off` — каждая запись разбирается отдельно; `on` — склеиваем. */
    mode: CallConversationMode;
    /** Самая длинная пауза между записями одного разговора, минут. */
    windowMin: number;
    /** То же в секундах — так окно принимает цепочка записей. */
    windowSec: number;
}

/** Значения настроек по ключам, как их отдаёт читатель настроек вендора. */
export type ConversationSettingValues = Readonly<
    Record<string, string | null | undefined>
>;

/**
 * Значения настроек → действующие. Мусор вместо режима или числа — значение
 * по умолчанию; число вне диапазона — ближайшая граница.
 */
export function conversationSettingsOf(
    values: ConversationSettingValues,
): ConversationSettings {
    const mode = values.CALL_CONVERSATION_MODE?.trim();
    const windowMin = integerSettingValue(
        values.CALL_CONVERSATION_WINDOW_MIN,
        WINDOW_RULE,
    );

    return {
        mode: isOneOf(CALL_CONVERSATION_MODES, mode)
            ? mode
            : CALL_CONVERSATION_MODE_DEFAULT,
        windowMin,
        windowSec: windowMin * CONVERSATION_SEC_PER_MINUTE,
    };
}

/** Настройки склейки одним обращением; сбой чтения — значения по умолчанию. */
export async function readConversationSettings(
    reader: Pick<VendorSettingsReader, 'getMany'>,
    logger: Pick<Logger, 'warn'>,
): Promise<ConversationSettings> {
    try {
        return conversationSettingsOf(
            await reader.getMany(CALL_CONVERSATION_SETTING_KEYS),
        );
    } catch (error) {
        logger.warn(
            `Настройки склейки записей не прочитаны (${(error as Error).message}) — действуют значения по умолчанию`,
        );

        return conversationSettingsOf({});
    }
}
