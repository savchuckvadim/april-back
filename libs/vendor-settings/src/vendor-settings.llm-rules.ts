import type { VendorSettingDefinition } from './vendor-settings.registry';
import {
    type IntegerSettingRule,
    integerInRange,
} from './vendor-settings.validators';

/**
 * Целочисленные настройки шлюза модели разборов звонков: диапазоны и
 * умолчания (одно место правды для админки и приложений) и общая сборка их
 * описаний. Описания — в vendor-settings.llm.ts и
 * vendor-settings.llm-conversation.ts; публичное API — через
 * vendor-settings.llm.ts.
 */

/** Целочисленные настройки шлюза: диапазон для админки и значение по умолчанию. */
export const LLM_INTEGER_SETTING_RULES = {
    // Выше 300 000 бесполезно: fetch Node (undici) сам рвёт ожидание
    // заголовков ответа на пяти минутах.
    VIBECODE_ANALYSIS_TIMEOUT_MS: {
        min: 30_000,
        max: 300_000,
        defaultValue: 180_000,
    },
    // Ожидание очереди входит в срок задачи разбора (45 минут), а один
    // разбор — это 3–4 прохода и итог: описание предупреждает, что меньше
    // 3–4 ставить не стоит.
    LLM_VIBECODE_KEY_CONCURRENCY: { min: 1, max: 50, defaultValue: 6 },
    LLM_VIBECODE_CONCURRENCY: { min: 1, max: 200, defaultValue: 12 },
    LLM_CIRCUIT_FAILURES: { min: 1, max: 100, defaultValue: 5 },
    LLM_CIRCUIT_WINDOW_SEC: { min: 30, max: 86_400, defaultValue: 600 },
    LLM_CIRCUIT_COOLDOWN_SEC: { min: 30, max: 86_400, defaultValue: 300 },
    LLM_FALLBACK_TIMEOUT_MS: {
        min: 10_000,
        max: 300_000,
        defaultValue: 180_000,
    },
    // Длинный разговор по частям: порог — знаков расшифровки (получасовой
    // разговор — около 25 тысяч), часть — знаков в одном запросе конспекта.
    // Константы приложения event-sales (LONG_CALL_THRESHOLD_CHARS,
    // LONG_CALL_PART_CHARS) берут умолчание отсюда — одно место правды.
    CALL_LONG_THRESHOLD_CHARS: {
        min: 10_000,
        max: 200_000,
        defaultValue: 25_000,
    },
    CALL_LONG_PART_CHARS: { min: 3_000, max: 20_000, defaultValue: 9_000 },
    // Несколько записей — один разговор: окно между записями, минут. Окно
    // приложения event-sales (CONVERSATION_WINDOW_MIN) берёт умолчание отсюда.
    CALL_CONVERSATION_WINDOW_MIN: { min: 5, max: 180, defaultValue: 30 },
    // Перезвон из другой карточки CRM: самая длинная пауза, минут. Шире окна
    // склейки не действует — сервис берёт меньшее из двух.
    CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN: {
        min: 1,
        max: 180,
        defaultValue: 10,
    },
} as const satisfies Record<string, IntegerSettingRule>;
export type LlmIntegerSettingKey = keyof typeof LLM_INTEGER_SETTING_RULES;

/** Концовка подсказки: когда новое значение начинает действовать. */
export const LLM_SETTING_LIVE_HINT =
    'Действует в течение минуты, перезапуск не нужен.';

/** Описание целочисленной настройки: проверка, пример и умолчание — из правила. */
export function integerSetting(
    key: LlmIntegerSettingKey,
    group: VendorSettingDefinition['group'],
    texts: Pick<VendorSettingDefinition, 'label' | 'description' | 'howTo'>,
): VendorSettingDefinition {
    const rule = LLM_INTEGER_SETTING_RULES[key];
    return {
        key,
        group,
        ...texts,
        secret: false,
        example: String(rule.defaultValue),
        defaultValue: String(rule.defaultValue),
        validate: integerInRange(rule),
    };
}
