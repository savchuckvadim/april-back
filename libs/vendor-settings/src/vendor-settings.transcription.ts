import {
    CLOUD_WHISPER_ORDER_KEY,
    CLOUD_WHISPER_ORDERS,
    CLOUDRU_DEFAULT_WHISPER_MODEL,
    CLOUDRU_WHISPER_MODEL_KEY,
    DEFAULT_CLOUD_WHISPER_ORDER,
} from '@lib/ai-presets';
import type { VendorSettingDefinition } from './vendor-settings.registry';
import {
    decimalInRange,
    type IntegerSettingRule,
    integerInRange,
    oneOf,
} from './vendor-settings.validators';

/**
 * Цена распознавания для подсчёта расхода по порталам в админке
 * (13.11.2026, «какой портал сколько денег съел»). Платные распознаватели —
 * Yandex SpeechKit и, с 08.12.2026, облачный Whisper Cloud.ru; VibeCode,
 * Groq и свой Whisper мы не оплачиваем.
 *
 * Цена — в копейках за минуту, а не в рублях за секунду. Тариф Яндекса на
 * 13.11.2026 — 0,01 ₽ за секунду асинхронного распознавания (60 копеек за
 * минуту), отложенный режим — 0,0025 ₽ (15 копеек); цена Яндекса — целая.
 * Тариф Cloud.ru на 03.12.2026 — 0,0061 ₽ за секунду, то есть 36,6 копейки
 * за минуту: целым числом её не записать без потери, поэтому у Cloud.ru
 * цена дробная (до двух знаков после запятой, decimalInRange).
 */
export const TRANSCRIPTION_SPEND_SETTING_RULES = {
    YANDEX_STT_KOPECKS_PER_MINUTE: { min: 1, max: 100_000, defaultValue: 60 },
    CLOUDRU_WHISPER_KOPECKS_PER_MINUTE: {
        min: 0.01,
        max: 100_000,
        defaultValue: 36.6,
    },
} as const satisfies Record<string, IntegerSettingRule>;

export const TRANSCRIPTION_SPEND_SETTING_KEYS = [
    'YANDEX_STT_KOPECKS_PER_MINUTE',
    'CLOUDRU_WHISPER_KOPECKS_PER_MINUTE',
] as const;

export const TRANSCRIPTION_SPEND_SETTINGS: readonly VendorSettingDefinition[] =
    [
        {
            key: 'YANDEX_STT_KOPECKS_PER_MINUTE',
            group: 'llm-gateway',
            label: 'Яндекс: цена минуты распознавания, копеек',
            description:
                'Сколько стоит минута записи в Yandex SpeechKit. По ней админка считает расход на распознавание по порталам: в сводке статистики и в карточке портала, и по ней же срабатывает месячный лимит Яндекса портала. Звонок короче 15 секунд Яндекс считает как 15 секунд. Cloud.ru считается по своей цене (ниже); VibeCode, Groq и свой Whisper — бесплатно. По умолчанию 60 копеек — 0,01 ₽ за секунду, тариф асинхронного распознавания на ноябрь 2026.',
            howTo: 'Цена — в тарифах SpeechKit на yandex.cloud или в детализации счёта. Действует в течение минуты, перезапуск не нужен; пересчитываются и прошлые месяцы.',
            secret: false,
            example: '60',
            defaultValue: '60',
            validate: integerInRange(
                TRANSCRIPTION_SPEND_SETTING_RULES.YANDEX_STT_KOPECKS_PER_MINUTE,
            ),
        },
        {
            key: 'CLOUDRU_WHISPER_KOPECKS_PER_MINUTE',
            group: 'llm-gateway',
            label: 'Cloud.ru: цена минуты распознавания (Whisper), копеек',
            description:
                'Сколько стоит минута записи, распознанная облачным Whisper в Cloud.ru (запас за Groq, см. «Облачное распознавание (Whisper): порядок»). По ней админка считает расход на распознавание: строка «Whisper · Cloud.ru» в сводке статистики и в карточке портала. Считаются фактические секунды, без минимума. В месячный лимит Яндекса портала не входит. Можно с долями копейки: по умолчанию 36,6 — 0,0061 ₽ за секунду, тариф Cloud.ru на декабрь 2026.',
            howTo: 'Цена — в тарифах Foundation Models на cloud.ru (модель Audio-to-Text) или в детализации счёта; копейки за минуту = рубли за секунду × 6000. Дробная часть — через запятую или точку, до двух знаков. Действует в течение минуты, перезапуск не нужен; пересчитываются и прошлые месяцы.',
            secret: false,
            example: '36,6',
            defaultValue: '36,6',
            validate: decimalInRange(
                TRANSCRIPTION_SPEND_SETTING_RULES.CLOUDRU_WHISPER_KOPECKS_PER_MINUTE,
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
