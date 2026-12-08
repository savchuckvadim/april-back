import {
    CLOUD_WHISPER_ORDER_KEY,
    CLOUD_WHISPER_ORDERS,
    CLOUDRU_DEFAULT_WHISPER_MODEL,
    CLOUDRU_WHISPER_MODEL_KEY,
    DEFAULT_CLOUD_WHISPER_ORDER,
} from '@lib/ai-presets';
import type { VendorSettingDefinition } from './vendor-settings.registry';
import {
    type IntegerSettingRule,
    integerInRange,
    oneOf,
} from './vendor-settings.validators';

/**
 * Цена распознавания для подсчёта расхода по порталам в админке
 * (13.11.2026, «какой портал сколько денег съел»). Платный распознаватель
 * один — Yandex SpeechKit; VibeCode и свой Whisper мы не оплачиваем.
 *
 * Цена — в копейках за минуту, а не в рублях за секунду: настройки админки
 * целочисленные. Тариф Яндекса на 13.11.2026 — 0,01 ₽ за секунду
 * асинхронного распознавания (60 копеек за минуту), отложенный режим —
 * 0,0025 ₽ (15 копеек).
 */
export const TRANSCRIPTION_SPEND_SETTING_RULES = {
    YANDEX_STT_KOPECKS_PER_MINUTE: { min: 1, max: 100_000, defaultValue: 60 },
} as const satisfies Record<string, IntegerSettingRule>;

export const TRANSCRIPTION_SPEND_SETTING_KEYS = [
    'YANDEX_STT_KOPECKS_PER_MINUTE',
] as const;

export const TRANSCRIPTION_SPEND_SETTINGS: readonly VendorSettingDefinition[] =
    [
        {
            key: 'YANDEX_STT_KOPECKS_PER_MINUTE',
            group: 'llm-gateway',
            label: 'Яндекс: цена минуты распознавания, копеек',
            description:
                'Сколько стоит минута записи в Yandex SpeechKit. По ней админка считает расход на распознавание по порталам: в сводке статистики и в карточке портала. Звонок короче 15 секунд Яндекс считает как 15 секунд. Остальные распознаватели (VibeCode, свой Whisper) считаются бесплатными. По умолчанию 60 копеек — 0,01 ₽ за секунду, тариф асинхронного распознавания на ноябрь 2026.',
            howTo: 'Цена — в тарифах SpeechKit на yandex.cloud или в детализации счёта. Действует в течение минуты, перезапуск не нужен; пересчитываются и прошлые месяцы.',
            secret: false,
            example: '60',
            defaultValue: '60',
            validate: integerInRange(
                TRANSCRIPTION_SPEND_SETTING_RULES.YANDEX_STT_KOPECKS_PER_MINUTE,
            ),
        },
    ];

/**
 * Облачное распознавание «по ключу» (08.12.2026): Cloud.ru добавлен третьим
 * запасом за Groq. Порядок облаков и имя модели Cloud.ru меняются в
 * админке без выкладки; разбор значений — @lib/ai-presets и
 * whisper-env-settings в call-lib.
 */
export const TRANSCRIPTION_WHISPER_SETTING_KEYS = [
    CLOUD_WHISPER_ORDER_KEY,
    CLOUDRU_WHISPER_MODEL_KEY,
] as const;

export const TRANSCRIPTION_WHISPER_SETTINGS: readonly VendorSettingDefinition[] =
    [
        {
            key: CLOUD_WHISPER_ORDER_KEY,
            group: 'ai-keys',
            label: 'Облачное распознавание (Whisper): порядок',
            description:
                'Кто распознаёт запись, когда до неё дошла очередь Whisper — запасного распознавания после VibeCode и Яндекса или основного в режиме «Whisper». Первое облако в списке пробуется первым, второе — если первое отказало. Облако без ключа пропускается. Groq — зарубежный, через прокси; Cloud.ru — российское облако, около 0,37 ₽ за минуту записи. Не действует, если задан свой адрес Whisper (TRANSCRIPTION_WHISPER_BASE_URL).',
            howTo: 'groq,cloudru — сначала Groq, за ним Cloud.ru (по умолчанию); cloudru,groq — сначала Cloud.ru; groq или cloudru — только одно облако. Действует в течение минуты, перезапуск не нужен.',
            secret: false,
            example: DEFAULT_CLOUD_WHISPER_ORDER,
            defaultValue: DEFAULT_CLOUD_WHISPER_ORDER,
            validate: oneOf(CLOUD_WHISPER_ORDERS),
        },
        {
            key: CLOUDRU_WHISPER_MODEL_KEY,
            group: 'ai-keys',
            label: 'Модель распознавания Cloud.ru',
            description:
                'Какой моделью Cloud.ru распознаёт речь, когда задан «Ключ Cloud.ru». Пусто — действует модель по умолчанию. Каталог Cloud.ru меняется: если модель сняли, имя меняется здесь, выкладка не нужна.',
            howTo: 'console.cloud.ru → Foundation Models → Модели → модель с типом «Audio-to-Text» → кнопка «Использовать»: имя — в примере вызова.',
            secret: false,
            example: CLOUDRU_DEFAULT_WHISPER_MODEL,
            defaultValue: CLOUDRU_DEFAULT_WHISPER_MODEL,
        },
    ];
