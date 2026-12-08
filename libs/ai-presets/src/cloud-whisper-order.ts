/**
 * Облачное распознавание речи «по ключу»: какие облака отвечают за очередь
 * Whisper и в каком порядке. Одно место правды для настройки в админке
 * (@lib/vendor-settings) и для маршрута распознавания (call-lib).
 *
 * Облака два: Groq (зарубежный, через исходящий прокси) и Cloud.ru
 * (российское облако, по тарифу 03.12.2026 — 0,0061 ₽ за секунду записи).
 * Первый в порядке пробуется первым, второй — запасной, если первый отказал.
 * Облако без ключа в порядке пропускается.
 */

export const CLOUD_WHISPER_PROVIDERS = ['groq', 'cloudru'] as const;
export type CloudWhisperProvider = (typeof CLOUD_WHISPER_PROVIDERS)[number];

/** Имя настройки порядка (она же переменная окружения). */
export const CLOUD_WHISPER_ORDER_KEY = 'TRANSCRIPTION_CLOUD_WHISPER_ORDER';

/** Допустимые значения настройки порядка. */
export const CLOUD_WHISPER_ORDERS = [
    'groq,cloudru',
    'cloudru,groq',
    'groq',
    'cloudru',
] as const;
export type CloudWhisperOrder = (typeof CLOUD_WHISPER_ORDERS)[number];

/**
 * По умолчанию Groq остаётся первым, Cloud.ru — запас за ним: до проверки
 * Cloud.ru на живых записях поведение распознавания не меняется.
 */
export const DEFAULT_CLOUD_WHISPER_ORDER: CloudWhisperOrder = 'groq,cloudru';

const isOrder = (value: string): value is CloudWhisperOrder =>
    (CLOUD_WHISPER_ORDERS as readonly string[]).includes(value);

/** Порядок облаков из значения настройки; пусто или мусор — по умолчанию. */
export function cloudWhisperOrderOf(
    raw: string | null | undefined,
): CloudWhisperProvider[] {
    const value = (raw ?? '').replace(/\s+/g, '').toLowerCase();
    const order = isOrder(value) ? value : DEFAULT_CLOUD_WHISPER_ORDER;
    return order.split(',') as CloudWhisperProvider[];
}
