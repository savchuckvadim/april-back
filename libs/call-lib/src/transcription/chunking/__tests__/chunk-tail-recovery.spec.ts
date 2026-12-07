import type { TranscriptSegment } from '../../types/transcript-segment.types';
import { ChunkTailRecovery } from '../chunk-tail-recovery';
import type { DoneChunk } from '../chunk-progress.store';
import type { ChunkAttempt, ChunkInfo } from '../chunked-transcription.types';
import type { Mp3Chunk } from '../mp3-split.util';
import { phoneMp3 } from './mp3.fixture';

/** 4167 телефонных кадров ≈ 300 с. */
const AUDIO = phoneMp3(4167);

const segment = (
    startSec: number,
    endSec: number,
    text: string,
): TranscriptSegment => ({ startSec, endSec, speaker: 'unknown', text });

const chunk: Mp3Chunk = {
    index: 0,
    startSec: 0,
    endSec: 300.024,
    buffer: AUDIO,
};

const lossy: DoneChunk = {
    provider: 'VibeCode',
    text: 'начало',
    segments: [segment(0, 10, 'начало')],
};

function setup(
    count: number,
    answer: () => Promise<{
        text: string;
        segments: TranscriptSegment[] | null;
    }>,
) {
    const calls: ChunkInfo[] = [];
    const attempt: ChunkAttempt = {
        provider: 'VibeCode',
        transcribe: (_buffer, _fileName, info) => {
            calls.push(info);
            return answer();
        },
    };
    const logger = {
        log: jest.fn<void, [string]>(),
        warn: jest.fn<void, [string]>(),
    };
    const recovery = new ChunkTailRecovery({
        callKey: 'k',
        fileName: 'call.mp3',
        audio: AUDIO,
        count,
        recordingEndSec: 300.024,
        attempts: [attempt],
        logger,
    });
    return { recovery, calls, logger };
}

const withText = () =>
    Promise.resolve({ text: 'хвост', segments: [segment(1, 200, 'хвост')] });

describe('ChunkTailRecovery', () => {
    it('предел: дополнительных кусков не больше числа кусков + 1', async () => {
        const { recovery, calls, logger } = setup(1, withText);

        const outcomes: string[] = [];
        for (let round = 0; round < 3; round++) {
            const checked = await recovery.check(chunk, lossy);
            outcomes.push(checked.tail?.outcome ?? '');
        }

        expect(outcomes).toEqual(['recovered', 'recovered', 'limit']);
        expect(calls).toHaveLength(2);
        expect(String(logger.warn.mock.calls.at(-1)?.[0])).toContain(
            'исчерпан предел (2 на звонок)',
        );
    });

    it('покрытый кусок — без вызовов, итог covered', async () => {
        const { recovery, calls } = setup(5, withText);
        const checked = await recovery.check(chunk, {
            ...lossy,
            segments: [segment(0, 295, 'всё')],
        });
        expect(checked.tail).toEqual({
            outcome: 'covered',
            lostSec: 5.02,
            uncoveredSec: 0,
        });
        expect(calls).toEqual([]);
    });

    it('кусок без таймкодов — не проверяется, но пишется в журнал', async () => {
        const { recovery, calls, logger } = setup(5, withText);
        const checked = await recovery.check(chunk, {
            ...lossy,
            segments: null,
        });
        expect(checked.tail?.outcome).toBe('untimed');
        expect(calls).toEqual([]);
        expect(String(logger.log.mock.calls[0]?.[0])).toContain(
            'кусок 1 из 5: без таймкодов — потерю конца куска проверить нечем',
        );
    });

    it('хвост без таймкодов — вставить некуда, кусок как был', async () => {
        const { recovery } = setup(5, () =>
            Promise.resolve({ text: 'что-то', segments: null }),
        );
        const checked = await recovery.check(chunk, lossy);
        expect(checked.segments).toEqual(lossy.segments);
        expect(checked.tail).toMatchObject({
            outcome: 'failed',
            provider: 'VibeCode',
        });
    });

    it('хвост влит в кусок: текст и сегменты, след в итоге', async () => {
        const { recovery, calls } = setup(5, withText);
        const checked = await recovery.check(chunk, lossy);

        expect(calls[0]).toMatchObject({ index: 0, tail: true });
        expect(calls[0].startSec).toBeCloseTo(7.992, 3);
        expect(checked.text).toBe('начало хвост');
        expect(checked.tail).toMatchObject({
            outcome: 'recovered',
            lostSec: 290.02,
            words: 1,
        });
        // Хвост покрыл до ~208 с из 300 — осталось ~92 с.
        expect(checked.tail?.uncoveredSec).toBeGreaterThan(90);
    });
});
