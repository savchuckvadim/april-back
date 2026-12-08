import { Logger } from '@nestjs/common';
import { WhisperCompatibleTranscriptionService } from '../services/whisper-compatible-transcription.service';

/**
 * Запасное облако распознавания (08.12.2026): Groq отказал — запись уходит
 * в Cloud.ru (или наоборот, по порядку из настройки). Мокается только fetch.
 */
const directEgress = {
    fetch: (url: string, init?: RequestInit) => fetch(url, init),
};

const makeService = (values: Record<string, string>) =>
    new WhisperCompatibleTranscriptionService(
        { get: (key: string) => values[key] } as never,
        directEgress as never,
    );

const BOTH = { GROQ_API_KEY: 'gsk', CLOUDRU_API_KEY: 'cloud-key' };
const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const CLOUDRU_URL =
    'https://foundation-models.api.cloud.ru/v1/audio/transcriptions';

const reply = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status });

interface SentRequest {
    url: string;
    auth: string | undefined;
    model: FormDataEntryValue | null;
    format: FormDataEntryValue | null;
}

describe('WhisperCompatibleTranscriptionService — запасное облако', () => {
    let fetchMock: jest.Mock;
    let warn: jest.SpyInstance;

    const sent = (): SentRequest[] =>
        (fetchMock.mock.calls as [string, RequestInit][]).map(
            ([url, init]) => ({
                url,
                auth: (init.headers as Record<string, string>).Authorization,
                model: (init.body as FormData).get('model'),
                format: (init.body as FormData).get('response_format'),
            }),
        );

    const transcribe = (values: Record<string, string> = BOTH) =>
        makeService(values).transcribeDetailed(Buffer.from('a'), 'call.mp3');

    beforeEach(() => {
        fetchMock = jest.fn();
        global.fetch = fetchMock as unknown as typeof fetch;
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('Groq ответил — Cloud.ru не трогаем', async () => {
        fetchMock.mockResolvedValueOnce(reply(200, { text: 'привет' }));

        await expect(transcribe()).resolves.toEqual({
            text: 'привет',
            segments: null,
            cloud: 'groq',
        });
        expect(sent().map(request => request.url)).toEqual([GROQ_URL]);
        expect(warn).not.toHaveBeenCalled();
    });

    it('Groq отказал (503) — запись уходит в Cloud.ru: его адрес, ключ и модель, сегменты наружу', async () => {
        fetchMock
            .mockResolvedValueOnce(reply(503, { error: 'unavailable' }))
            .mockResolvedValueOnce(
                reply(200, { text: 'из Cloud.ru', segments: [{ start: 0 }] }),
            );

        await expect(transcribe()).resolves.toEqual({
            text: 'из Cloud.ru',
            segments: [{ start: 0 }],
            // Ответил запасной — в расход пойдёт платный Cloud.ru.
            cloud: 'cloudru',
        });
        expect(sent()).toEqual([
            {
                url: GROQ_URL,
                auth: 'Bearer gsk',
                model: 'whisper-large-v3-turbo',
                format: 'verbose_json',
            },
            {
                url: CLOUDRU_URL,
                auth: 'Bearer cloud-key',
                model: 'openai/whisper-large-v3',
                format: 'verbose_json',
            },
        ]);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'пробую запасной (openai/whisper-large-v3)',
            ),
        );
    });

    it('сбой сети у первого облака — тоже повод для запасного', async () => {
        fetchMock
            .mockRejectedValueOnce(new TypeError('fetch failed'))
            .mockResolvedValueOnce(reply(200, { text: 'ок' }));

        await expect(transcribe()).resolves.toEqual({
            text: 'ок',
            segments: null,
            cloud: 'cloudru',
        });
        expect(sent().map(request => request.url)).toEqual([
            GROQ_URL,
            CLOUDRU_URL,
        ]);
    });

    it('порядок «cloudru,groq»: первым идёт Cloud.ru, Groq — запасным', async () => {
        fetchMock
            .mockResolvedValueOnce(reply(500, { error: 'boom' }))
            .mockResolvedValueOnce(reply(200, { text: 'из Groq' }));

        await expect(
            transcribe({
                ...BOTH,
                TRANSCRIPTION_CLOUD_WHISPER_ORDER: 'cloudru,groq',
            }),
        ).resolves.toEqual({ text: 'из Groq', segments: null, cloud: 'groq' });
        expect(sent().map(request => request.url)).toEqual([
            CLOUDRU_URL,
            GROQ_URL,
        ]);
    });

    it('формат не принят (400) — повтор без формата в ТОМ ЖЕ облаке, а не уход к запасному', async () => {
        fetchMock
            .mockResolvedValueOnce(reply(400, { error: 'response_format' }))
            .mockResolvedValueOnce(reply(200, { text: 'только текст' }));

        await expect(transcribe()).resolves.toEqual({
            text: 'только текст',
            segments: null,
            cloud: 'groq',
        });
        expect(sent().map(request => [request.url, request.format])).toEqual([
            [GROQ_URL, 'verbose_json'],
            [GROQ_URL, null],
        ]);
    });

    it('отказали оба облака — наружу ошибка последнего', async () => {
        fetchMock
            .mockResolvedValueOnce(reply(503, { error: 'groq down' }))
            .mockResolvedValueOnce(reply(502, { error: 'cloud down' }));

        await expect(transcribe()).rejects.toThrow(
            'Whisper (openai/whisper-large-v3) failed [502]',
        );
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('свой Whisper портала запасного не имеет: отказал — ошибка, облака не трогаем', async () => {
        fetchMock.mockResolvedValueOnce(reply(503, { error: 'gpu down' }));

        await expect(
            makeService(BOTH).transcribeDetailed(Buffer.from('a'), 'c.mp3', {
                baseUrl: 'http://client-gpu:9000/v1',
                apiKey: null,
                model: 'large-v3-turbo',
            }),
        ).rejects.toThrow('Whisper (large-v3-turbo) failed [503]');
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('свой Whisper портала ответил — облака нет (cloud: null)', async () => {
        fetchMock.mockResolvedValueOnce(reply(200, { text: 'с GPU клиента' }));

        await expect(
            makeService(BOTH).transcribeDetailed(Buffer.from('a'), 'c.mp3', {
                baseUrl: 'http://client-gpu:9000/v1',
                apiKey: null,
                model: 'large-v3-turbo',
            }),
        ).resolves.toEqual({
            text: 'с GPU клиента',
            segments: null,
            cloud: null,
        });
    });
});
