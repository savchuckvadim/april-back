import {
    WHISPER_ENV_KEYS,
    type WhisperEndpoint,
    whisperEndpointChain,
    whisperEnvSettingsOf,
} from '../services/whisper-env-settings';

/**
 * Общий endpoint Whisper: свой сервер или облака по ключу. Cloud.ru —
 * третий запас распознавания за Groq (08.12.2026); порядок меняется
 * настройкой TRANSCRIPTION_CLOUD_WHISPER_ORDER.
 */
const settingsOf = (values: Record<string, string>) =>
    whisperEnvSettingsOf(key => values[key]);

const GROQ: WhisperEndpoint = {
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: 'gsk',
    model: 'whisper-large-v3-turbo',
    cloud: 'groq',
};
const CLOUDRU: WhisperEndpoint = {
    baseUrl: 'https://foundation-models.api.cloud.ru/v1',
    apiKey: 'cloud-key',
    model: 'openai/whisper-large-v3',
    cloud: 'cloudru',
};
const BOTH = { GROQ_API_KEY: 'gsk', CLOUDRU_API_KEY: 'cloud-key' };

describe('whisperEnvSettingsOf — облака по ключу', () => {
    it('нет ни адреса, ни ключей — endpoint не задан', () => {
        expect(settingsOf({}).endpoint).toBeNull();
    });

    it('только ключ Groq — один Groq, без запасного (как раньше)', () => {
        expect(settingsOf({ GROQ_API_KEY: 'gsk' }).endpoint).toEqual(GROQ);
    });

    it('оба ключа, порядок по умолчанию: Groq первым, Cloud.ru — запасным за ним', () => {
        expect(settingsOf(BOTH).endpoint).toEqual({
            ...GROQ,
            fallback: CLOUDRU,
        });
    });

    it('порядок «cloudru,groq»: Cloud.ru первым, Groq — запасным', () => {
        expect(
            settingsOf({
                ...BOTH,
                TRANSCRIPTION_CLOUD_WHISPER_ORDER: 'cloudru,groq',
            }).endpoint,
        ).toEqual({ ...CLOUDRU, fallback: GROQ });
    });

    it('порядок из одного облака — второе не участвует, даже с ключом', () => {
        expect(
            settingsOf({ ...BOTH, TRANSCRIPTION_CLOUD_WHISPER_ORDER: 'groq' })
                .endpoint,
        ).toEqual(GROQ);
        expect(
            settingsOf({
                ...BOTH,
                TRANSCRIPTION_CLOUD_WHISPER_ORDER: 'cloudru',
            }).endpoint,
        ).toEqual(CLOUDRU);
        // Выбрано облако без ключа — распознавать некому.
        expect(
            settingsOf({
                GROQ_API_KEY: 'gsk',
                TRANSCRIPTION_CLOUD_WHISPER_ORDER: 'cloudru',
            }).endpoint,
        ).toBeNull();
    });

    it('облако без ключа пропускается: только ключ Cloud.ru — Cloud.ru один', () => {
        expect(settingsOf({ CLOUDRU_API_KEY: 'cloud-key' }).endpoint).toEqual(
            CLOUDRU,
        );
    });

    it('порядок с пробелами и в другом регистре читается; мусор — порядок по умолчанию', () => {
        expect(
            settingsOf({
                ...BOTH,
                TRANSCRIPTION_CLOUD_WHISPER_ORDER: ' CloudRu , Groq ',
            }).endpoint,
        ).toEqual({ ...CLOUDRU, fallback: GROQ });
        expect(
            settingsOf({
                ...BOTH,
                TRANSCRIPTION_CLOUD_WHISPER_ORDER: 'yandex',
            }).endpoint,
        ).toEqual({ ...GROQ, fallback: CLOUDRU });
    });

    it('модель распознавания Cloud.ru меняется настройкой', () => {
        expect(
            settingsOf({
                CLOUDRU_API_KEY: 'cloud-key',
                CLOUDRU_WHISPER_MODEL: 'openai/whisper-next',
            }).endpoint?.model,
        ).toBe('openai/whisper-next');
    });

    it('у облачного звена записано облако — по нему расход отличает платный Cloud.ru', () => {
        const chain = whisperEndpointChain(settingsOf(BOTH).endpoint ?? GROQ);
        expect(chain.map(step => step.cloud)).toEqual(['groq', 'cloudru']);
    });

    it('свой адрес Whisper важнее облаков: он один, запасных нет, облака нет', () => {
        const settings = settingsOf({
            ...BOTH,
            TRANSCRIPTION_WHISPER_BASE_URL: 'http://whisper:8000/v1/',
            TRANSCRIPTION_WHISPER_API_KEY: 'k',
        });
        expect(settings.endpoint).toEqual({
            baseUrl: 'http://whisper:8000/v1',
            apiKey: 'k',
            model: 'Systran/faster-whisper-large-v3',
        });
    });

    it('ключ Cloud.ru, его модель и порядок читаются из настроек вендора', () => {
        expect(WHISPER_ENV_KEYS).toEqual(
            expect.arrayContaining([
                'GROQ_API_KEY',
                'CLOUDRU_API_KEY',
                'CLOUDRU_WHISPER_MODEL',
                'TRANSCRIPTION_CLOUD_WHISPER_ORDER',
            ]),
        );
    });
});

describe('whisperEndpointChain', () => {
    it('endpoint и его запасные по порядку; без запасного — один', () => {
        expect(whisperEndpointChain(GROQ)).toEqual([GROQ]);
        const chain = whisperEndpointChain({ ...GROQ, fallback: CLOUDRU });
        expect(chain.map(step => step.model)).toEqual([
            GROQ.model,
            CLOUDRU.model,
        ]);
        expect(
            whisperEndpointChain({ ...GROQ, fallback: null }).map(
                step => step.model,
            ),
        ).toEqual([GROQ.model]);
    });
});
