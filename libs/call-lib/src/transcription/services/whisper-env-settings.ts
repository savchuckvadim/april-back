import {
    CLOUD_WHISPER_ORDER_KEY,
    CLOUDRU_DEFAULT_BASE_URL,
    CLOUDRU_DEFAULT_WHISPER_MODEL,
    CLOUDRU_WHISPER_MODEL_KEY,
    type CloudWhisperProvider,
    cloudWhisperOrderOf,
    GROQ_BASE_URL,
    groqPresetOf,
} from '@lib/ai-presets';

/**
 * Общий Whisper-совместимый endpoint приложения — чистый разбор настроек,
 * один на сервис распознавания и на чек-лист готовности в админке (он не
 * поднимает Yandex-модули ради этих строк).
 *
 * Кто отвечает за очередь Whisper:
 * 1. явный адрес TRANSCRIPTION_WHISPER_BASE_URL — свой сервер, только он;
 * 2. иначе облака по ключу в порядке настройки
 *    TRANSCRIPTION_CLOUD_WHISPER_ORDER (по умолчанию Groq, за ним Cloud.ru):
 *    первое облако с ключом — основное, следующее — запасное (`fallback`).
 * Cloud.ru добавлен 08.12.2026 третьим запасом распознавания: тот же ключ,
 * что у запасной модели разборов («Ключ Cloud.ru»).
 */

/** Куда слать запись: адрес без хвостового слэша, ключ (null — без авторизации), модель. */
export interface WhisperEndpoint {
    baseUrl: string;
    apiKey: string | null;
    model: string;
    /**
     * Облако по ключу, если endpoint — облачный (Groq, Cloud.ru): по нему
     * расход отличает платный Cloud.ru от бесплатного. Свой сервер
     * (TRANSCRIPTION_WHISPER_BASE_URL или Whisper портала) — без облака.
     */
    cloud?: CloudWhisperProvider;
    /** Запасной endpoint: пробуется, если этот отказал. Нет — null или пусто. */
    fallback?: WhisperEndpoint | null;
}

/** Общий Whisper-совместимый endpoint приложения и модель по умолчанию. */
export interface WhisperEnvSettings {
    /** null — нет ни своего адреса, ни ключа облака (Groq, Cloud.ru). */
    endpoint: WhisperEndpoint | null;
    defaultModel: string;
}

export const WHISPER_DEFAULT_MODEL = 'Systran/faster-whisper-large-v3';

/** Настройки общего endpoint'а; ключи облаков можно задать и в админке. */
export const WHISPER_ENV_KEYS = [
    'TRANSCRIPTION_WHISPER_BASE_URL',
    'TRANSCRIPTION_WHISPER_API_KEY',
    'TRANSCRIPTION_WHISPER_MODEL',
    'GROQ_API_KEY',
    'GROQ_WHISPER_MODEL',
    'CLOUDRU_API_KEY',
    CLOUDRU_WHISPER_MODEL_KEY,
    CLOUD_WHISPER_ORDER_KEY,
] as const;

type Getter = (key: string) => string | undefined;

/** Облако по ключу: endpoint или null, если ключа нет. */
function cloudEndpointOf(
    provider: CloudWhisperProvider,
    get: Getter,
): WhisperEndpoint | null {
    const read = (key: string): string => (get(key) ?? '').trim();
    if (provider === 'groq') {
        const groq = groqPresetOf(get);
        return groq
            ? {
                  baseUrl: GROQ_BASE_URL,
                  apiKey: groq.apiKey,
                  model: groq.whisperModel,
                  cloud: provider,
              }
            : null;
    }
    const apiKey = read('CLOUDRU_API_KEY');
    return apiKey
        ? {
              baseUrl: CLOUDRU_DEFAULT_BASE_URL,
              apiKey,
              model:
                  read(CLOUDRU_WHISPER_MODEL_KEY) ||
                  CLOUDRU_DEFAULT_WHISPER_MODEL,
              cloud: provider,
          }
        : null;
}

/** Цепочка облаков: первое — основное, остальные — запасом друг за другом. */
function chainOf(
    endpoints: readonly WhisperEndpoint[],
): WhisperEndpoint | null {
    return endpoints.reduceRight<WhisperEndpoint | null>(
        (fallback, endpoint) =>
            fallback ? { ...endpoint, fallback } : endpoint,
        null,
    );
}

/** Разбор настроек общего endpoint'а (см. шапку файла). */
export function whisperEnvSettingsOf(get: Getter): WhisperEnvSettings {
    const read = (key: string): string => (get(key) ?? '').trim();
    const defaultModel =
        read('TRANSCRIPTION_WHISPER_MODEL') || WHISPER_DEFAULT_MODEL;
    const baseUrl = read('TRANSCRIPTION_WHISPER_BASE_URL').replace(/\/+$/, '');
    if (baseUrl) {
        return {
            endpoint: {
                baseUrl,
                apiKey: read('TRANSCRIPTION_WHISPER_API_KEY') || null,
                model: defaultModel,
            },
            defaultModel,
        };
    }
    const clouds = cloudWhisperOrderOf(read(CLOUD_WHISPER_ORDER_KEY))
        .map(provider => cloudEndpointOf(provider, get))
        .filter((endpoint): endpoint is WhisperEndpoint => endpoint !== null);
    return { endpoint: chainOf(clouds), defaultModel };
}

/** Endpoint и его запасные по порядку. */
export function whisperEndpointChain(
    endpoint: WhisperEndpoint,
): WhisperEndpoint[] {
    const chain: WhisperEndpoint[] = [];
    for (
        let step: WhisperEndpoint | null | undefined = endpoint;
        step;
        step = step.fallback
    ) {
        chain.push(step);
    }
    return chain;
}
