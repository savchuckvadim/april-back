import { cloudWhisperModelOf } from '../cloud-whisper-models';
import {
    CLOUD_WHISPER_ORDERS,
    DEFAULT_CLOUD_WHISPER_ORDER,
    cloudWhisperOrderOf,
} from '../cloud-whisper-order';
import {
    CLOUDRU_DEFAULT_BASE_URL,
    CLOUDRU_DEFAULT_WHISPER_MODEL,
} from '../cloudru.preset';
import { GROQ_BASE_URL, groqPresetOf } from '../groq.preset';

const env =
    (values: Record<string, string>) =>
    (key: string): string | undefined =>
        values[key];

describe('groqPresetOf', () => {
    it('без GROQ_API_KEY пресета нет; ключ из пробелов — тоже', () => {
        expect(groqPresetOf(env({}))).toBeNull();
        expect(groqPresetOf(env({ GROQ_API_KEY: '  ' }))).toBeNull();
    });

    it('с ключом — модели по умолчанию; GROQ_MODEL и GROQ_WHISPER_MODEL их переопределяют', () => {
        expect(groqPresetOf(env({ GROQ_API_KEY: ' gsk ' }))).toEqual({
            apiKey: 'gsk',
            llmModel: 'openai/gpt-oss-120b',
            whisperModel: 'whisper-large-v3-turbo',
        });
        expect(
            groqPresetOf(
                env({
                    GROQ_API_KEY: 'gsk',
                    GROQ_MODEL: 'moonshotai/kimi-k2-instruct-0905',
                    GROQ_WHISPER_MODEL: 'whisper-large-v3',
                }),
            ),
        ).toMatchObject({
            llmModel: 'moonshotai/kimi-k2-instruct-0905',
            whisperModel: 'whisper-large-v3',
        });
        expect(GROQ_BASE_URL).toBe('https://api.groq.com/openai/v1');
    });
});

describe('cloudWhisperModelOf', () => {
    it('Groq и OpenAI — свои модели; свой сервер и кривой адрес — null', () => {
        expect(cloudWhisperModelOf('https://api.groq.com/openai/v1')).toBe(
            'whisper-large-v3-turbo',
        );
        expect(cloudWhisperModelOf('https://API.OpenAI.com/v1/')).toBe(
            'whisper-1',
        );
        expect(cloudWhisperModelOf('http://gpu.local:8000/v1')).toBeNull();
        expect(cloudWhisperModelOf('not a url')).toBeNull();
    });
});

describe('облачное распознавание: Cloud.ru и порядок облаков', () => {
    it('адрес Cloud.ru — модель распознавания Cloud.ru', () => {
        expect(CLOUDRU_DEFAULT_BASE_URL).toBe(
            'https://foundation-models.api.cloud.ru/v1',
        );
        expect(cloudWhisperModelOf(CLOUDRU_DEFAULT_BASE_URL)).toBe(
            'openai/whisper-large-v3',
        );
        expect(CLOUDRU_DEFAULT_WHISPER_MODEL).toBe('openai/whisper-large-v3');
    });

    it('порядок по умолчанию — Groq, за ним Cloud.ru; пусто и мусор — он же', () => {
        expect(DEFAULT_CLOUD_WHISPER_ORDER).toBe('groq,cloudru');
        expect(cloudWhisperOrderOf(undefined)).toEqual(['groq', 'cloudru']);
        expect(cloudWhisperOrderOf('')).toEqual(['groq', 'cloudru']);
        expect(cloudWhisperOrderOf('whisper')).toEqual(['groq', 'cloudru']);
    });

    it('каждое допустимое значение настройки читается как записано', () => {
        expect(
            CLOUD_WHISPER_ORDERS.map(order => cloudWhisperOrderOf(order)),
        ).toEqual([
            ['groq', 'cloudru'],
            ['cloudru', 'groq'],
            ['groq'],
            ['cloudru'],
        ]);
        expect(cloudWhisperOrderOf(' CloudRU , groq ')).toEqual([
            'cloudru',
            'groq',
        ]);
    });
});
