import { CLOUDRU_DEFAULT_MODEL } from '@lib/ai-presets';
import type { VendorSettingDefinition } from './vendor-settings.registry';
import {
    type IntegerSettingRule,
    integerInRange,
    oneOf,
    validateUrl,
} from './vendor-settings.validators';

/**
 * Настройки шлюза модели разборов звонков в админке (11.11.2026, решение
 * владельца — «не в env, а в админке»):
 * - группа «llm-gateway» — сколько ждать ответ VibeCode, сколько запросов
 *   разом, предохранитель поставщиков, разбор длинных разговоров по частям;
 * - в группу «ai-keys», к ключам Groq и Cloud.ru, — свой запасной поставщик
 *   (любой OpenAI-совместимый).
 *
 * Читают их @lib/llm-gateway (LlmGatewaySettingsService) и @lib/vibecode
 * (таймаут разбора) через общий читатель: значение из админки действует в
 * течение минуты без перезапуска, env с тем же именем — запасной путь.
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

/**
 * Как просить JSON у запасного поставщика: `json_schema` — строгая схема в
 * response_format; `json_object` — только «верни JSON», схема дописывается
 * в системный промпт (модели без structured output).
 */
export const LLM_FALLBACK_JSON_MODES = ['json_schema', 'json_object'] as const;
export type LlmFallbackJsonMode = (typeof LLM_FALLBACK_JSON_MODES)[number];
export const LLM_FALLBACK_JSON_MODE_DEFAULT: LlmFallbackJsonMode =
    'json_schema';

/**
 * Разбор длинного разговора по частям: выключатель. `off` — разговор уходит
 * в модель целиком, как раньше; `on` — режется на части (конспект каждой +
 * сводка разговора).
 */
export const CALL_LONG_PARTS_MODES = ['off', 'on'] as const;
export type CallLongPartsMode = (typeof CALL_LONG_PARTS_MODES)[number];
export const CALL_LONG_PARTS_MODE_DEFAULT: CallLongPartsMode = 'off';

/** Настройки разбора длинных разговоров по частям — их читает сервис event-sales. */
export const CALL_LONG_SETTING_KEYS = [
    'CALL_LONG_PARTS_MODE',
    'CALL_LONG_THRESHOLD_CHARS',
    'CALL_LONG_PART_CHARS',
] as const;

/**
 * Несколько записей одного звонка — один разговор: выключатель. `off` —
 * каждая запись разбирается отдельно, как раньше; `on` — записи, между
 * которыми оборвалась связь, склеиваются, разбор стоит у последней записи.
 */
export const CALL_CONVERSATION_MODES = ['off', 'on'] as const;
export type CallConversationMode = (typeof CALL_CONVERSATION_MODES)[number];
export const CALL_CONVERSATION_MODE_DEFAULT: CallConversationMode = 'off';

/**
 * Склейка записей, привязанных к разным карточкам CRM (менеджер перезвонил из
 * контакта вместо сделки, из другой сделки): `off` — такие записи не ищутся
 * вовсе, как раньше; `shadow` — разбор как при `off`, а пары дополнительно
 * ищутся и проверяются моделью, ответ пишется в журнал (каждая пара один
 * раз), записи не склеиваются; `on` — склеиваются.
 */
export const CALL_CONVERSATION_OTHER_ENTITY_MODES = [
    'off',
    'shadow',
    'on',
] as const;
export type CallConversationOtherEntityMode =
    (typeof CALL_CONVERSATION_OTHER_ENTITY_MODES)[number];
export const CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT: CallConversationOtherEntityMode =
    'off';

/** Настройки склейки записей в один разговор — их читает сервис event-sales. */
export const CALL_CONVERSATION_SETTING_KEYS = [
    'CALL_CONVERSATION_MODE',
    'CALL_CONVERSATION_WINDOW_MIN',
    'CALL_CONVERSATION_OTHER_ENTITY_MODE',
    'CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN',
] as const;

/** Группа «Разборы звонков: очередь к модели, ожидание и предохранитель». */
export const LLM_GATEWAY_SETTING_KEYS = [
    'VIBECODE_ANALYSIS_TIMEOUT_MS',
    'LLM_VIBECODE_KEY_CONCURRENCY',
    'LLM_VIBECODE_CONCURRENCY',
    'LLM_CIRCUIT_FAILURES',
    'LLM_CIRCUIT_WINDOW_SEC',
    'LLM_CIRCUIT_COOLDOWN_SEC',
    ...CALL_LONG_SETTING_KEYS,
    ...CALL_CONVERSATION_SETTING_KEYS,
] as const;

/** Свой запасной поставщик разборов — в группе ключей AI-сервисов. */
export const LLM_FALLBACK_SETTING_KEYS = [
    'LLM_FALLBACK_BASE_URL',
    'LLM_FALLBACK_API_KEY',
    'LLM_FALLBACK_MODEL',
    'LLM_FALLBACK_JSON_MODE',
    'LLM_FALLBACK_TIMEOUT_MS',
] as const;

const LIVE = 'Действует в течение минуты, перезапуск не нужен.';

/** Кто считается запасным поставщиком — одна фраза для нескольких описаний. */
const ANY_FALLBACK =
    'Действует для любого запасного поставщика: по кредам LLM портала, своего, Cloud.ru и Groq.';

/** Описание целочисленной настройки: проверка, пример и умолчание — из правила. */
function integerSetting(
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

export const LLM_GATEWAY_SETTINGS: readonly VendorSettingDefinition[] = [
    integerSetting('VIBECODE_ANALYSIS_TIMEOUT_MS', 'llm-gateway', {
        label: 'VibeCode: сколько ждать ответ модели, мс',
        description:
            'Сколько ждать ответ модели VibeCode на один запрос, в миллисекундах. Действует для всех запросов к VibeCode во всех приложениях April: проходы разбора звонков, определение типа звонка, AI-сводка отчёта KPI, помощник поддержки. Отсчёт идёт с отправки запроса, ожидание своей очереди сюда не входит. Не дождались — запрос уходит к запасному поставщику; если не ответил никто, разбор звонка позже переделает догон (до 30 звонков портала в час, три попытки). По умолчанию 180 000 (3 минуты). Больше 300 000 (5 минут) поставить нельзя: на пяти минутах соединение обрывает сама платформа сервера.',
        howTo: `Если в журнале часто встречается «timeout after 180000 ms», а повтор потом проходит, поднимите до 300 000 и посмотрите журнал за день. ${LIVE}`,
    }),
    integerSetting('LLM_VIBECODE_KEY_CONCURRENCY', 'llm-gateway', {
        label: 'VibeCode: запросов разом на один портал',
        description:
            'Сколько запросов к VibeCode одновременно уходит с ключа одного портала, остальные ждут своей очереди; у каждого приложения April свой счёт. Разбор звонка — это 3–4 прохода и итог, а приложение разбирает до 9 звонков разом: без этого предела с одного ключа уходило до 36 запросов, и затор у модели создавали мы сами. Время в очереди входит в общий срок разбора звонка (45 минут), поэтому меньше 3–4 ставить не стоит: разборы растянутся и могут не уложиться. По умолчанию 6.',
        howTo: `Если вызову пришлось ждать, журнал разборов пишет у него «ждал слота N мс». Запросы подолгу ждут очереди, а таймаутов нет — предел можно поднять. Таймаутов много — опустить, но не ниже 3–4. ${LIVE}`,
    }),
    integerSetting('LLM_VIBECODE_CONCURRENCY', 'llm-gateway', {
        label: 'VibeCode: запросов разом на всё приложение',
        description:
            'Общий предел одновременных запросов к VibeCode со всех порталов в одном приложении April (у каждого приложения свой счёт). Нужен, чтобы сервер не заваливал модель, когда разборы идут сразу у нескольких клиентов. По умолчанию 12.',
        howTo: `Обычно вдвое больше предела на портал. ${LIVE}`,
    }),
    integerSetting('LLM_CIRCUIT_FAILURES', 'llm-gateway', {
        label: 'Предохранитель: сбоев подряд до паузы',
        description:
            'Сколько временных сбоев поставщика модели подряд ставят его на паузу. Временный сбой — нет ответа в срок, ошибка сервера, «слишком много запросов» или обрыв сети. Любой удачный ответ обнуляет счёт. На паузе запросы сразу идут к запасному поставщику, а не ждут срок ответа каждый. О начале и конце паузы приходит сообщение в телеграм. По умолчанию 5.',
        howTo: `Меньше — пауза наступает раньше и чаще. Больше — дольше терпим сбои основного поставщика. ${LIVE}`,
    }),
    integerSetting('LLM_CIRCUIT_WINDOW_SEC', 'llm-gateway', {
        label: 'Предохранитель: за сколько секунд копятся сбои',
        description:
            'За какое время должна набраться серия сбоев: отсчёт идёт от первого сбоя серии, не набралась — счёт начинается заново. По умолчанию 600 (10 минут): пять сбоев подряд за десять минут ставят поставщика на паузу.',
        howTo: `Меньше — пауза только при плотной серии сбоев. ${LIVE}`,
    }),
    integerSetting('LLM_CIRCUIT_COOLDOWN_SEC', 'llm-gateway', {
        label: 'Предохранитель: длина паузы, секунд',
        description:
            'Сколько поставщик стоит на паузе. Пока она идёт, к нему уходит только один пробный запрос за раз, и то лишь когда запасной не ответил. Удачный ответ снимает паузу сразу. По умолчанию 300 (5 минут).',
        howTo: 'Новое значение действует со следующей паузы, текущая доживает свой срок. Перезапуск не нужен.',
    }),
    {
        key: 'CALL_LONG_PARTS_MODE',
        group: 'llm-gateway',
        label: 'Длинные разговоры: разбор по частям',
        description:
            'Длинный разговор режется на части; по каждой части модель пишет конспект, затем сводит их, и разбор идёт по сводке и дословным отрывкам. Выключено — разговор уходит в модель целиком, как раньше. По умолчанию выключено.',
        howTo: `Впишите on, чтобы включить, или off, чтобы выключить. Сначала проверьте на нескольких длинных звонках, что разбор получился не хуже прежнего. ${LIVE}`,
        secret: false,
        example: CALL_LONG_PARTS_MODE_DEFAULT,
        defaultValue: CALL_LONG_PARTS_MODE_DEFAULT,
        validate: oneOf(CALL_LONG_PARTS_MODES),
    },
    integerSetting('CALL_LONG_THRESHOLD_CHARS', 'llm-gateway', {
        label: 'Длинные разговоры: с какой длины расшифровки считать разговор длинным, знаков',
        description:
            'Расшифровка длиннее этого числа знаков разбирается по частям. Получасовой разговор — примерно 25 тысяч знаков. Короче — разбирается целиком, как раньше. Работает, когда включён разбор по частям. По умолчанию 25 000.',
        howTo: `Меньше — по частям разбирается больше звонков: запросов к модели больше, но каждый короче. Больше — по частям идут только самые длинные. ${LIVE}`,
    }),
    integerSetting('CALL_LONG_PART_CHARS', 'llm-gateway', {
        label: 'Длинные разговоры: размер одной части, знаков',
        description:
            'Сколько знаков в одной части. Меньше — больше запросов к модели, но каждый короче. Соседние части перекрываются примерно на десятую долю размера, чтобы не потерять фразу на стыке. По умолчанию 9 000.',
        howTo: `Держите размер части заметно меньше порога длинного разговора: иначе разговор у порога не разрежется на части. ${LIVE}`,
    }),
    {
        key: 'CALL_CONVERSATION_MODE',
        group: 'llm-gateway',
        label: 'Несколько записей — один разговор',
        description:
            'Если связь оборвалась и разговор продолжился следующей записью, записи разбираются как один разговор. Разбор стоит у последней записи, остальные показываются как её части. Выключено — каждая запись разбирается отдельно, как раньше. По умолчанию выключено.',
        howTo: `Впишите on, чтобы включить, или off, чтобы выключить. Сначала проверьте на нескольких звонках с оборвавшейся связью, что записи склеились верно. ${LIVE}`,
        secret: false,
        example: CALL_CONVERSATION_MODE_DEFAULT,
        defaultValue: CALL_CONVERSATION_MODE_DEFAULT,
        validate: oneOf(CALL_CONVERSATION_MODES),
    },
    integerSetting('CALL_CONVERSATION_WINDOW_MIN', 'llm-gateway', {
        label: 'Несколько записей: сколько минут между записями считать одним разговором',
        description:
            'Следующая запись того же менеджера по той же сделке считается продолжением, если началась не позже этого числа минут после конца предыдущей и модель подтвердила по тексту, что это тот же разговор. Работает, когда включена склейка записей. По умолчанию 30.',
        howTo: `Меньше — склеивается меньше записей и проверок у модели меньше. Больше — находится и долгий перезвон, но проверяется больше записей, которые одним разговором не были. ${LIVE}`,
    }),
    {
        key: 'CALL_CONVERSATION_OTHER_ENTITY_MODE',
        group: 'llm-gateway',
        label: 'Несколько записей: перезвон из другой карточки',
        description:
            'Склеивать ли записи, привязанные к разным карточкам: менеджер перезвонил из карточки контакта вместо сделки или из другой сделки. Выключено — ищутся только записи той же карточки, как раньше. Теневой режим — разбор идёт ровно как при выключенном, а дополнительно такие пары проверяются моделью и пишутся в журнал строкой «теневая проверка», каждая пара один раз (повторный ответ из кэша в журнал не пишется); записи не склеиваются и ничего не помечается. Включено — записи склеиваются, если модель уверенно подтвердила тот же разговор с тем же собеседником. Ошибочную склейку назад не разобрать, поэтому по умолчанию выключено. Работает, когда включена склейка записей.',
        howTo: `Впишите off, shadow или on. Сначала включите shadow на несколько дней и посмотрите в журнале строки «теневая проверка»: сколько пар нашлось, что ответила модель и сколько это стоило. ${LIVE}`,
        secret: false,
        example: CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT,
        defaultValue: CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT,
        validate: oneOf(CALL_CONVERSATION_OTHER_ENTITY_MODES),
    },
    integerSetting('CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN', 'llm-gateway', {
        label: 'Несколько записей: пауза для перезвона из другой карточки, минут',
        description:
            'Запись из другой карточки считается возможным продолжением, только если началась не позже этого числа минут после конца предыдущей. Больше окна склейки записей не действует: тогда действует оно. Работает, когда перезвон из другой карточки включён или в теневом режиме. По умолчанию 10.',
        howTo: `Меньше — меньше пар на проверку и меньше риск склеить звонки двум разным клиентам подряд. ${LIVE}`,
    }),
];

export const LLM_FALLBACK_SETTINGS: readonly VendorSettingDefinition[] = [
    {
        key: 'LLM_FALLBACK_BASE_URL',
        group: 'ai-keys',
        label: 'Свой запасной поставщик разборов: адрес',
        description:
            'Любой OpenAI-совместимый сервис, который отвечает вместо VibeCode, когда тот не ответил: Cloud.ru Evolution, Yandex AI Studio, свой сервер с vLLM или Ollama. Запасной поставщик у портала один: креды LLM из карточки портала, иначе этот адрес с моделью, иначе ключ Cloud.ru, иначе ключ Groq. Если не ответил и он, дальше никого — звонок дозаполнит догон.',
        howTo: 'Адрес до /v1 включительно, например https://foundation-models.api.cloud.ru/v1. Если сервис за рубежом, добавьте его хост в хосты прокси.',
        secret: false,
        example: 'https://foundation-models.api.cloud.ru/v1',
        validate: validateUrl,
    },
    {
        key: 'LLM_FALLBACK_API_KEY',
        group: 'ai-keys',
        label: 'Свой запасной поставщик разборов: ключ',
        description:
            'Ключ к адресу выше. Хранится зашифрованным. Для своего сервера без авторизации оставьте пустым.',
        howTo: 'Ключ выдаёт консоль поставщика, раздел API-ключей.',
        secret: true,
        example: 'ключ из консоли поставщика',
    },
    {
        key: 'LLM_FALLBACK_MODEL',
        group: 'ai-keys',
        label: 'Свой запасной поставщик разборов: модель',
        description: 'Имя модели у поставщика. Без модели адрес не действует.',
        howTo: `Как в каталоге поставщика, например ${CLOUDRU_DEFAULT_MODEL} у Cloud.ru.`,
        secret: false,
        example: CLOUDRU_DEFAULT_MODEL,
    },
    {
        key: 'LLM_FALLBACK_JSON_MODE',
        group: 'ai-keys',
        label: 'Запасной поставщик: как просить ответ в JSON',
        description: `json_schema — строгая схема ответа (OpenAI, vLLM, Yandex AI Studio, часть моделей Cloud.ru). json_object — только «верни JSON», схема дописывается в инструкцию: для моделей без строгой схемы. ${ANY_FALLBACK} По умолчанию json_schema.`,
        howTo: 'Если запасной поставщик отвечает ошибкой про response_format или json_schema, поставьте json_object.',
        secret: false,
        example: LLM_FALLBACK_JSON_MODE_DEFAULT,
        defaultValue: LLM_FALLBACK_JSON_MODE_DEFAULT,
        validate: oneOf(LLM_FALLBACK_JSON_MODES),
    },
    integerSetting('LLM_FALLBACK_TIMEOUT_MS', 'ai-keys', {
        label: 'Запасной поставщик: сколько ждать ответ, мс',
        description: `Сколько ждать ответ запасного поставщика на один запрос, в миллисекундах. ${ANY_FALLBACK} По умолчанию 180 000 (3 минуты), больше 300 000 поставить нельзя.`,
        howTo: LIVE,
    }),
];
