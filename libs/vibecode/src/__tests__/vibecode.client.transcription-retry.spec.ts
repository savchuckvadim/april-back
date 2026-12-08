import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { delay } from '@lib/shared/lib/utils/delay.util';
import {
    VIBECODE_TRANSCRIPTION_FAST_FAILURE_MS,
    VIBECODE_TRANSCRIPTION_RETRY_DELAYS_MS,
    VIBECODE_TRANSCRIPTION_RETRY_JITTER_MS,
    isTranscriptionBusy,
    isTranscriptionNetworkFailure,
    transcriptionRetryDelayMs,
} from '../transcription-retry.util';
import { VibeCodeClient } from '../vibecode.client';

jest.mock('@lib/shared/lib/utils/delay.util', () => ({
    delay: jest.fn(() => Promise.resolve()),
}));

const API_KEY = 'vibe-key';
const AUDIO = Buffer.from('audio');
const RETRIES = VIBECODE_TRANSCRIPTION_RETRY_DELAYS_MS.length;
const delayMock = delay as jest.MockedFunction<typeof delay>;

function makeClient(): VibeCodeClient {
    const configService = {
        get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    return new VibeCodeClient(configService);
}

/** Ответ VibeCode или сбой сети (fetch не получил ответа). */
type FetchStep = { status: number; body: unknown } | { networkError: string };

/** Подмена глобального fetch: шаги отдаются по очереди. */
function mockFetchSequence(steps: FetchStep[]): jest.Mock {
    const fetchMock = jest.fn();
    for (const step of steps) {
        if ('networkError' in step) {
            fetchMock.mockRejectedValueOnce(new TypeError(step.networkError));
            continue;
        }
        fetchMock.mockResolvedValueOnce({
            ok: step.status < 400,
            status: step.status,
            json: () => Promise.resolve(step.body),
            text: () => Promise.resolve(JSON.stringify(step.body)),
        });
    }
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
}

const BUSY: FetchStep = {
    status: 429,
    body: { error: 'too many concurrent audio uploads on this instance' },
};
const DONE: FetchStep = {
    status: 200,
    body: { text: 'привет', segments: [{ start: 0 }] },
};

const formatOf = (fetchMock: jest.Mock, index: number) =>
    (fetchMock.mock.calls[index] as [string, { body: FormData }])[1].body.get(
        'response_format',
    );

const transcribe = () =>
    makeClient().transcribeAudioDetailed(AUDIO, 'call.mp3', API_KEY);

describe('VibeCodeClient — повтор распознавания, когда VibeCode занят', () => {
    const originalFetch = globalThis.fetch;
    let warn: jest.SpyInstance;

    beforeEach(() => {
        delayMock.mockClear();
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => {
        globalThis.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    it('отказ 429 — пауза и повтор тем же форматом: таймкоды не теряются', async () => {
        const fetchMock = mockFetchSequence([BUSY, DONE]);

        const result = await transcribe();

        expect(result).toEqual({ text: 'привет', segments: [{ start: 0 }] });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(formatOf(fetchMock, 1)).toBe('verbose_json');
        expect(delayMock).toHaveBeenCalledTimes(1);
        const pause = delayMock.mock.calls[0][0];
        expect(pause).toBeGreaterThanOrEqual(2_000);
        expect(pause).toBeLessThanOrEqual(
            2_000 + VIBECODE_TRANSCRIPTION_RETRY_JITTER_MS,
        );
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(`повтор 1 из ${RETRIES}`),
        );
    });

    it('VibeCode занят дольше всех повторов — ошибка 429 наружу, дальше решает роутер', async () => {
        const fetchMock = mockFetchSequence(
            Array.from({ length: RETRIES + 1 }, () => BUSY),
        );

        await expect(transcribe()).rejects.toThrow(
            'Vibecode transcription failed [429]',
        );
        expect(fetchMock).toHaveBeenCalledTimes(RETRIES + 1);
        expect(delayMock).toHaveBeenCalledTimes(RETRIES);
        // Паузы растут: 2, 4 и 8 секунд плюс случайная добавка.
        delayMock.mock.calls.forEach(([pause], index) => {
            const base = VIBECODE_TRANSCRIPTION_RETRY_DELAYS_MS[index];
            expect(pause).toBeGreaterThanOrEqual(base);
            expect(pause).toBeLessThanOrEqual(
                base + VIBECODE_TRANSCRIPTION_RETRY_JITTER_MS,
            );
        });
    });

    it('быстрый сбой сети («fetch failed») — тоже повтор', async () => {
        const fetchMock = mockFetchSequence([
            { networkError: 'fetch failed' },
            DONE,
        ]);

        await expect(transcribe()).resolves.toMatchObject({ text: 'привет' });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(delayMock).toHaveBeenCalledTimes(1);
    });

    it('сбой сети после долгого ожидания не повторяется — ошибка наружу сразу', async () => {
        const fetchMock = mockFetchSequence([{ networkError: 'fetch failed' }]);
        // Попытка «длилась» дольше порога быстрого сбоя.
        jest.spyOn(Date, 'now')
            .mockReturnValueOnce(0)
            .mockReturnValue(VIBECODE_TRANSCRIPTION_FAST_FAILURE_MS);

        await expect(transcribe()).rejects.toThrow('fetch failed');
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(delayMock).not.toHaveBeenCalled();
    });

    it.each([401, 404, 413, 500, 503])(
        'ошибку %i ожидание не лечит — повтора нет',
        async status => {
            const fetchMock = mockFetchSequence([
                { status, body: { error: 'nope' } },
            ]);

            await expect(transcribe()).rejects.toThrow(
                `Vibecode transcription failed [${status}]`,
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(delayMock).not.toHaveBeenCalled();
        },
    );

    it('таймаут запроса не повторяется: повтор стоил бы ещё столько же', async () => {
        const fetchMock = jest
            .fn()
            .mockRejectedValueOnce(
                new DOMException(
                    'The operation was aborted due to timeout',
                    'TimeoutError',
                ),
            );
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        await expect(transcribe()).rejects.toThrow('aborted due to timeout');
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(delayMock).not.toHaveBeenCalled();
    });

    it('формат не принят, а повтор без формата упёрся в 429 — пауза и ещё попытка без формата', async () => {
        const fetchMock = mockFetchSequence([
            { status: 400, body: { error: 'unsupported response_format' } },
            BUSY,
            { status: 200, body: { text: 'только текст' } },
        ]);

        await expect(transcribe()).resolves.toEqual({
            text: 'только текст',
            segments: null,
        });
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect([1, 2].map(index => formatOf(fetchMock, index))).toEqual([
            null,
            null,
        ]);
        expect(delayMock).toHaveBeenCalledTimes(1);
    });
});

describe('transcriptionRetryDelayMs — правила повтора', () => {
    const busy = new Error('Vibecode transcription failed [429]: busy');
    const network = new TypeError('fetch failed');

    it('пауза — по номеру повтора плюс случайная добавка; повторы кончились — null', () => {
        const pauseOf = (retriesDone: number, random: number) =>
            transcriptionRetryDelayMs({
                error: busy,
                retriesDone,
                elapsedMs: 100,
                random,
            });
        expect(pauseOf(0, 0)).toBe(2_000);
        expect(pauseOf(1, 0.5)).toBe(4_500);
        expect(pauseOf(2, 1)).toBe(9_000);
        expect(pauseOf(RETRIES, 0)).toBeNull();
    });

    it('429 повторяется при любой длительности попытки, сбой сети — только быстрый', () => {
        const pauseOf = (error: unknown, elapsedMs: number) =>
            transcriptionRetryDelayMs({
                error,
                retriesDone: 0,
                elapsedMs,
                random: 0,
            });
        const slow = VIBECODE_TRANSCRIPTION_FAST_FAILURE_MS;
        expect(pauseOf(busy, slow * 10)).toBe(2_000);
        expect(pauseOf(network, slow - 1)).toBe(2_000);
        expect(pauseOf(network, slow)).toBeNull();
    });

    it('признаки: 429 — «занят», «fetch failed» — сбой сети; остальное — ни то ни другое', () => {
        const failed = (status: number) =>
            new Error(`Vibecode transcription failed [${status}]: x`);
        expect(isTranscriptionBusy(busy)).toBe(true);
        expect(
            [400, 401, 404, 413, 500].some(status =>
                isTranscriptionBusy(failed(status)),
            ),
        ).toBe(false);
        expect(isTranscriptionNetworkFailure(network)).toBe(true);
        expect(isTranscriptionNetworkFailure(busy)).toBe(false);
        expect(isTranscriptionNetworkFailure('fetch failed')).toBe(false);
        expect(
            transcriptionRetryDelayMs({
                error: new Error('Empty transcription result from Vibecode'),
                retriesDone: 0,
                elapsedMs: 100,
            }),
        ).toBeNull();
    });
});
