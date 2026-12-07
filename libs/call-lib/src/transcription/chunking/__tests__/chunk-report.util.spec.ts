import {
    chunkFileName,
    chunkSummaryLine,
    summarizeTails,
    tailProviderChunks,
} from '../chunk-report.util';
import type { TailCheck } from '../chunk-tail.types';

const checks: (TailCheck | undefined)[] = [
    { outcome: 'covered', lostSec: 3, uncoveredSec: 0 },
    {
        outcome: 'recovered',
        lostSec: 48,
        uncoveredSec: 0,
        provider: 'VibeCode',
        fromSec: 260,
        toSec: 370,
        words: 90,
    },
    {
        outcome: 'silent',
        lostSec: 43,
        uncoveredSec: 43,
        provider: 'VibeCode',
        fromSec: 2898,
        toSec: 2943,
        words: 0,
    },
    { outcome: 'failed', lostSec: 30, uncoveredSec: 30 },
    undefined,
];

describe('итог хвостов в журнале', () => {
    it('сводка: дораспознано, не дораспознано, сколько осталось без текста', () => {
        expect(summarizeTails(checks)).toEqual({
            recovered: 2,
            failed: 1,
            uncoveredSec: 73,
        });
    });

    it('секунды хвостов — распознавателю, неудачные не считаются', () => {
        expect(tailProviderChunks(checks)).toEqual([
            { provider: 'VibeCode', startSec: 260, endSec: 370 },
            { provider: 'VibeCode', startSec: 2898, endSec: 2943 },
        ]);
    });

    it('итоговая строка — «дораспознано хвостов: K»', () => {
        const line = chunkSummaryLine({
            callKey: 'k',
            chunks: 10,
            chunkSec: 300,
            providers: { VibeCode: 10 },
            elapsedMs: 95_000,
            reused: 0,
            untimed: false,
            tails: summarizeTails(checks),
        });
        expect(line).toBe(
            'Звонок k: 10 кусков по 300 с, распознали: VibeCode 10 за 95 с ' +
                '(дораспознано хвостов: 2; хвостов не дораспознано: 1; осталось без текста: 73 с)',
        );
    });

    it('имя файла хвоста — .tail.mp3', () => {
        expect(chunkFileName('call.wav', 2, 12, true)).toBe(
            'call.part03of12.tail.mp3',
        );
    });
});
