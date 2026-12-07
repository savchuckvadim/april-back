import {
    chunkFileName,
    chunkSummaryLine,
    summarizeTails,
    tailAlertLine,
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

    it('сообщение в Telegram: сколько кусков потеряли конец и чем кончилось', () => {
        expect(tailAlertLine('gsr.bitrix24.ru:5721', 10, checks)).toBe(
            'Длинный звонок gsr.bitrix24.ru:5721: распознаватель не вернул конец у ' +
                '3 из 10 кусков, потеряно 121 с. Итог: дораспознано 1 (получено слов: 90), ' +
                'повтор без текста 1, не удалось дораспознать 1. Без текста осталось 73 с.',
        );
    });

    it('сообщение в Telegram: всё дораспознано — без «осталось»', () => {
        expect(
            tailAlertLine('k', 4, [
                {
                    outcome: 'recovered',
                    lostSec: 48,
                    uncoveredSec: 0,
                    words: 90,
                },
                { outcome: 'covered', lostSec: 3, uncoveredSec: 0 },
            ]),
        ).toBe(
            'Длинный звонок k: распознаватель не вернул конец у 1 из 4 кусков, ' +
                'потеряно 48 с. Итог: дораспознано 1 (получено слов: 90).',
        );
    });

    it('сообщения в Telegram нет, если концы кусков на месте', () => {
        expect(
            tailAlertLine('k', 3, [
                { outcome: 'covered', lostSec: 3, uncoveredSec: 0 },
                { outcome: 'untimed', lostSec: 0, uncoveredSec: 0 },
                undefined,
            ]),
        ).toBeNull();
    });

    it('имя файла хвоста — .tail.mp3', () => {
        expect(chunkFileName('call.wav', 2, 12, true)).toBe(
            'call.part03of12.tail.mp3',
        );
    });
});
