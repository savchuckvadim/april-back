import { CLOUDRU_DEFAULT_MODEL } from '@lib/ai-presets';
import {
    CALL_CONVERSATION_SETTING_KEYS,
    CALL_CONVERSATION_SETTINGS,
} from './vendor-settings.llm-conversation';
import {
    LLM_SETTING_LIVE_HINT as LIVE,
    integerSetting,
} from './vendor-settings.llm-rules';
import type { VendorSettingDefinition } from './vendor-settings.registry';
import { oneOf, validateUrl } from './vendor-settings.validators';

/**
 * Настройки шлюза модели разборов звонков в админке (11.11.2026, решение
 * владельца — «не в env, а в админке»):
 * - группа «llm-gateway» — сколько ждать ответ VibeCode, сколько запросов
 *   разом, предохранитель поставщиков, разбор длинных разговоров по частям,
 *   склейка записей в один разговор (vendor-settings.llm-conversation.ts);
 * - в группу «ai-keys», к ключам Groq и Cloud.ru, — свой запасной поставщик
 *   (любой OpenAI-совместимый).
 *
 * Читают их @lib/llm-gateway (LlmGatewaySettingsService) и @lib/vibecode
 * (таймаут разбора) через общий читатель: значение из админки действует в
 * течение минуты без перезапуска, env с тем же именем — запасной путь.
 * Диапазоны целочисленных настроек — vendor-settings.llm-rules.ts; оба
 * файла отдаются наружу отсюда, импорты по проекту прежние.
 */

export {
    LLM_INTEGER_SETTING_RULES,
    type LlmIntegerSettingKey,
} from './vendor-settings.llm-rules';
export * from './vendor-settings.llm-conversation';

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

/** Кто считается запасным поставщиком — одна фраза для нескольких описаний. */
const ANY_FALLBACK =
    'Действует для любого запасного поставщика: по кредам LLM портала, своего, Cloud.ru и Groq.';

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
    ...CALL_CONVERSATION_SETTINGS,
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
