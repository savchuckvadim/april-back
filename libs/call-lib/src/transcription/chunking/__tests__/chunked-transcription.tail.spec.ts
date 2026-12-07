import { Logger } from '@nestjs/common';
import type { TranscriptSegment } from '../../types/transcript-segment.types';
import { ChunkTranscriptionError } from '../chunk-transcription.error';
import { ChunkedTranscriptionService } from '../chunked-transcription.service';
import type {
    ChunkAttempt,
    ChunkInfo,
    ChunkRecognition,
} from '../chunked-transcription.types';
import { phoneMp3 } from './mp3.fixture';
import { createHashRedis, type HashRedis } from './redis-hash.fixture';

/**
 * 4167 телефонных кадров ≈ 300 с, куски по 60 с с нахлёстом 5 с:
 * [0; 65,016] [59,976; 125,064] [119,952; 185,04] [180; 245,016]
 * [239,976; 300,024].
 */
const AUDIO = phoneMp3(4167);
const CALL_KEY = 'gsr.bitrix24.ru:5721';

const segment = (
    startSec: number,
    endSec: number,
    text: string,
): TranscriptSegment => ({ startSec, endSec, speaker: 'unknown', text });

/** Кусок покрыт почти до конца. */
const full = (info: ChunkInfo): ChunkRecognition => {
    const text = `кусок ${info.index + 1}`;
    return {
        text,
        segments: [segment(20, info.endSec - info.startSec - 2, text)],
    };
};

/** Распознаватель кусков и хвостов по сценарию; ошибка — кусок падает. */
function scripted(
    script: (info: ChunkInfo) => ChunkRecognition | Error,
): ChunkAttempt & { calls: ChunkInfo[] } {
    const calls: ChunkInfo[] = [];
    return {
        provider: 'VibeCode',
        calls,
        transcribe: (_chunk, _fileName, info) => {
            calls.push(info);
            const answer = script(info);
            return answer instanceof Error
                ? Promise.reject(answer)
                : Promise.resolve(answer);
        },
    };
}

/** Кусок 2 обрывается на 30-й секунде; хвост — фраза и сегмент из зоны куска 3. */
const lostSecond = (
    tail: (info: ChunkInfo) => ChunkRecognition | Error,
    failOn: readonly number[] = [],
) =>
    scripted(info => {
        if (info.tail) return tail(info);
        if (failOn.includes(info.index + 1)) return new Error('[503] занят');
        if (info.index !== 1) return full(info);
        return {
            text: 'кусок 2 начало',
            segments: [segment(20, 30, 'кусок 2 начало')],
        };
    });

const tailWithText = (): ChunkRecognition => ({
    text: 'хвост второго куска чужая зона',
    segments: [
        segment(1, 10, 'хвост второго куска'),
        segment(80, 85, 'чужая зона'),
    ],
});

const tailCalls = (attempt: { calls: ChunkInfo[] }): ChunkInfo[] =>
    attempt.calls.filter(info => info.tail);

describe('ChunkedTranscriptionService — потерянный хвост куска', () => {
    let store: HashRedis;
    let service: ChunkedTranscriptionService;
    let lines: string[];
    /** Вызовы warn с параметрами — так сообщение уходит в Telegram. */
    let alerts: unknown[][];
    const remember = (message: unknown): void => {
        lines.push(String(message));
    };
    const rememberWarn = (...args: unknown[]): void => {
        remember(args[0]);
        if (args.length > 1) alerts.push(args);
    };

    const run = (attempt: ChunkAttempt, parallel = 3) =>
        service.transcribeChunked({
            callKey: CALL_KEY,
            audio: AUDIO,
            fileName: 'record-5721.mp3',
            chunkSec: 60,
            overlapSec: 5,
            parallel,
            attempts: [attempt],
        });

    const journal = (): string => lines.join('\n');

    beforeEach(() => {
        lines = [];
        alerts = [];
        store = createHashRedis();
        service = new ChunkedTranscriptionService(store.redis);
        jest.spyOn(Logger.prototype, 'log').mockImplementation(remember);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(rememberWarn);
    });

    afterEach(() => jest.restoreAllMocks());

    it('потерян хвост — ровно один вызов на нужный диапазон, текст в склейке, запас за зоной отброшен', async () => {
        const attempt = lostSecond(tailWithText);

        const result = await run(attempt);

        // Покрыто до 30 с из 65 → с 28 с куска (87,976 с записи) до конца
        // куска + 60 с (185,064 с), по кадрам 72 мс.
        expect(tailCalls(attempt)).toEqual([
            {
                index: 1,
                count: 5,
                startSec: 87.912,
                endSec: 185.112,
                tail: true,
            },
        ]);
        expect(attempt.calls).toHaveLength(6);
        expect(result?.text).toBe(
            'кусок 1 кусок 2 начало хвост второго куска кусок 3 кусок 4 кусок 5',
        );
        expect(result?.segments?.[2]).toMatchObject({
            startSec: 88.92,
            text: 'хвост второго куска',
        });
        expect(result?.tails).toEqual({
            recovered: 1,
            failed: 0,
            uncoveredSec: 0,
        });
        // Секунды хвоста идут в расход распознавателя, куски — нет.
        expect(result?.providers).toEqual({ VibeCode: 5 });
        // Куски: 65,016 + 65,088 + 65,088 + 65,016 + 60,048; хвост — 97,2.
        expect(result?.providerSeconds.VibeCode).toBeCloseTo(320.256 + 97.2, 2);
        expect(journal()).toContain(
            'кусок 2 из 5: распознаватель не вернул конец куска — потеряно 35 с',
        );
        expect(journal()).toContain('получено слов: 5');
        expect(journal()).toContain('дораспознано хвостов: 1');
        // Ровно одно сообщение на звонок уходит в Telegram.
        expect(alerts).toEqual([
            [
                'Длинный звонок gsr.bitrix24.ru:5721: распознаватель не вернул конец у ' +
                    '1 из 5 кусков, потеряно 35 с. Итог: дораспознано 1 (получено слов: 5).',
                { telegram: true },
            ],
        ]);
    });

    it('концы кусков на месте — сообщения в Telegram нет', async () => {
        await run(scripted(full));

        expect(alerts).toEqual([]);
    });

    it('повтор пустой — тишина в журнале, новых вызовов нет', async () => {
        const attempt = lostSecond(() => ({ text: '', segments: [] }));

        const result = await run(attempt);

        expect(tailCalls(attempt)).toHaveLength(1);
        expect(attempt.calls).toHaveLength(6);
        expect(result?.text).toBe(
            'кусок 1 кусок 2 начало кусок 3 кусок 4 кусок 5',
        );
        expect(journal()).toContain('не дал текста — считаем тишиной');
        expect(result?.tails.uncoveredSec).toBeCloseTo(35.09, 2);
    });

    it('повтор упал — звонок не падает, расшифровка как без дораспознавания', async () => {
        const attempt = lostSecond(() => new Error('[503] занят'));

        const result = await run(attempt);

        expect(result?.text).toBe(
            'кусок 1 кусок 2 начало кусок 3 кусок 4 кусок 5',
        );
        expect(result?.tails).toMatchObject({ recovered: 0, failed: 1 });
        expect(journal()).toContain(
            'хвост дораспознать не удалось (VibeCode: [503] занят) — расшифровка без него',
        );
    });

    it('у последнего куска — до конца записи без запаса', async () => {
        const attempt = scripted(info => {
            if (info.tail) return { text: '', segments: [] };
            if (info.index !== 4) return full(info);
            return { text: 'конец', segments: [segment(1, 30, 'конец')] };
        });

        await run(attempt);

        expect(tailCalls(attempt)).toEqual([
            expect.objectContaining({ index: 4, endSec: 300.024 }),
        ]);
        // 239,976 + 30 − 2 = 267,976 → начало кадра 3721 (267,912 с).
        expect(tailCalls(attempt)[0].startSec).toBeCloseTo(267.912, 3);
    });

    it('хвосты потеряны у всех кусков — по одному дораспознаванию на кусок, хвост повторно не проверяется', async () => {
        const attempt = scripted(info =>
            info.tail
                ? { text: 'ещё', segments: [segment(1, 6, 'ещё')] }
                : { text: 'мало', segments: [segment(1, 5, 'мало')] },
        );

        const result = await run(attempt);

        expect(
            tailCalls(attempt)
                .map(info => info.index)
                .sort(),
        ).toEqual([0, 1, 2, 3, 4]);
        expect(attempt.calls).toHaveLength(10);
        // Хвост дал 5 секунд текста — потеря осталась и видна в сводке.
        expect(result?.tails.recovered).toBe(5);
        expect(result?.tails.uncoveredSec).toBeGreaterThan(0);
        expect(journal()).toContain('без текста осталось');
    });

    it('повторный запуск джобы не дораспознаёт хвост второй раз', async () => {
        const first = lostSecond(tailWithText, [4]);
        await expect(run(first, 1)).rejects.toBeInstanceOf(
            ChunkTranscriptionError,
        );
        expect(tailCalls(first)).toHaveLength(1);

        const second = lostSecond(tailWithText);
        const result = await run(second);

        expect(tailCalls(second)).toEqual([]);
        expect(second.calls.map(info => info.index)).toEqual([3, 4]);
        expect(result?.text).toBe(
            'кусок 1 кусок 2 начало хвост второго куска кусок 3 кусок 4 кусок 5',
        );
    });
});
