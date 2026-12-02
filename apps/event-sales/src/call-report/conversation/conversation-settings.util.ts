import { CONVERSATION_SEC_PER_MINUTE } from '@lib/call-lib';
import type { Logger } from '@nestjs/common';
import {
    CALL_CONVERSATION_MODES,
    CALL_CONVERSATION_MODE_DEFAULT,
    CALL_CONVERSATION_OTHER_ENTITY_MODES,
    CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT,
    CALL_CONVERSATION_SETTING_KEYS,
    LLM_INTEGER_SETTING_RULES,
    integerSettingValue,
    type CallConversationMode,
    type CallConversationOtherEntityMode,
    type VendorSettingsReader,
} from '@lib/vendor-settings';
import { isOneOf } from '../long-call/long-call-parse.util';

/**
 * Настройки склейки записей из «Настроек приложения» (группа «шлюз модели»):
 * режим, окно между записями, режим перезвона из другой карточки CRM и окно
 * для него. Здесь — разбор прочитанных значений и чтение одним обращением;
 * читатель (админка и env) даёт ConversationSourceService.
 */

const WINDOW_RULE = LLM_INTEGER_SETTING_RULES.CALL_CONVERSATION_WINDOW_MIN;
const OTHER_ENTITY_WINDOW_RULE =
    LLM_INTEGER_SETTING_RULES.CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN;

/** Действующие настройки склейки записей. */
export interface ConversationSettings {
    /** `off` — каждая запись разбирается отдельно; `on` — склеиваем. */
    mode: CallConversationMode;
    /** Самая длинная пауза между записями одного разговора, минут. */
    windowMin: number;
    /** То же в секундах — так окно принимает цепочка записей. */
    windowSec: number;
    /**
     * Записи разных сущностей CRM: `off` — не ищутся (как до перезвона из
     * другой карточки), `shadow` — проверяются моделью только для журнала,
     * `on` — склеиваются.
     */
    otherEntityMode: CallConversationOtherEntityMode;
    /** Самая длинная пауза между записями разных сущностей, секунд; не больше `windowSec`. */
    otherEntityWindowSec: number;
}

/** Значения настроек по ключам, как их отдаёт читатель настроек вендора. */
export type ConversationSettingValues = Readonly<
    Record<string, string | null | undefined>
>;

/** Значение режима из списка; мусор — значение по умолчанию. */
function modeOf<T extends string>(
    raw: string | null | undefined,
    modes: readonly T[],
    fallback: T,
): T {
    const value = raw?.trim();

    return isOneOf(modes, value) ? value : fallback;
}

/**
 * Значения настроек → действующие. Мусор вместо режима или числа — значение
 * по умолчанию; число вне диапазона — ближайшая граница; окно разных
 * сущностей шире окна склейки — окно склейки.
 */
export function conversationSettingsOf(
    values: ConversationSettingValues,
): ConversationSettings {
    const windowMin = integerSettingValue(
        values.CALL_CONVERSATION_WINDOW_MIN,
        WINDOW_RULE,
    );
    const otherEntityWindowMin = Math.min(
        windowMin,
        integerSettingValue(
            values.CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN,
            OTHER_ENTITY_WINDOW_RULE,
        ),
    );

    return {
        mode: modeOf(
            values.CALL_CONVERSATION_MODE,
            CALL_CONVERSATION_MODES,
            CALL_CONVERSATION_MODE_DEFAULT,
        ),
        windowMin,
        windowSec: windowMin * CONVERSATION_SEC_PER_MINUTE,
        otherEntityMode: modeOf(
            values.CALL_CONVERSATION_OTHER_ENTITY_MODE,
            CALL_CONVERSATION_OTHER_ENTITY_MODES,
            CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT,
        ),
        otherEntityWindowSec:
            otherEntityWindowMin * CONVERSATION_SEC_PER_MINUTE,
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
