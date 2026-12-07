import type { TranscriptSegment } from '../../types/transcript-segment.types';
import { stitchChunkTranscripts } from '../chunk-stitch.util';
import {
    countWords,
    isTailLost,
    measureTailLoss,
    mergeTailSegments,
    residualLoss,
    tailRange,
} from '../chunk-tail.util';

const segment = (
    startSec: number,
    endSec: number,
    text: string,
): TranscriptSegment => ({ startSec, endSec, speaker: 'unknown', text });

describe('measureTailLoss / isTailLost', () => {
    it('кусок покрыт до конца — потери нет', () => {
        const loss = measureTailLoss(310, [
            segment(0, 100, 'начало'),
            segment(290, 305, 'конец'),
        ]);
        expect(loss).toEqual({ coveredSec: 305, lengthSec: 310, lostSec: 5 });
        expect(isTailLost(loss!)).toBe(false);
    });

    it('потеряно 48 с — хвост потерян (образец с прода: сегменты до 262 с)', () => {
        const loss = measureTailLoss(310, [segment(250, 262, 'фраза')]);
        expect(loss?.lostSec).toBe(48);
        expect(isTailLost(loss!)).toBe(true);
    });

    it('потеряно 160 с — хвост потерян', () => {
        const loss = measureTailLoss(310, [segment(100, 150, 'фраза')]);
        expect(loss?.lostSec).toBe(160);
        expect(isTailLost(loss!)).toBe(true);
    });

    it('последний кусок — то же относительно конца записи', () => {
        // Последний кусок 2700–2943 с: длина 243, текст до 200 с куска.
        const loss = measureTailLoss(243, [segment(10, 200, 'фраза')]);
        expect(loss?.lostSec).toBe(43);
        expect(isTailLost(loss!)).toBe(true);
    });

    it('порог 20 с: ровно 20 — не потеря, 20,5 — потеря', () => {
        expect(isTailLost(measureTailLoss(300, [segment(0, 280, 'а')])!)).toBe(
            false,
        );
        expect(
            isTailLost(measureTailLoss(300, [segment(0, 279.5, 'а')])!),
        ).toBe(true);
    });

    it('без таймкодов и без текста — мерить нечем (null)', () => {
        expect(measureTailLoss(310, null)).toBeNull();
        expect(measureTailLoss(310, [])).toBeNull();
        expect(measureTailLoss(310, [segment(0, 300, '  ')])).toBeNull();
    });

    it('сегменты не по порядку — покрытие по самому позднему концу', () => {
        expect(
            measureTailLoss(310, [segment(200, 300, 'б'), segment(0, 10, 'а')])
                ?.coveredSec,
        ).toBe(300);
    });
});

describe('tailRange', () => {
    it('обычный кусок: покрыто минус 2 с, до конца куска плюс 60 с (образец: 260–370)', () => {
        expect(tailRange({ fromSec: 0, toSec: 310 }, 262, 2950)).toEqual({
            fromSec: 260,
            toSec: 370,
        });
    });

    it('кусок в середине записи — от его начала', () => {
        expect(tailRange({ fromSec: 600, toSec: 910 }, 140, 2950)).toEqual({
            fromSec: 738,
            toSec: 970,
        });
    });

    it('запас не заходит за конец записи', () => {
        expect(tailRange({ fromSec: 600, toSec: 910 }, 250, 940)).toEqual({
            fromSec: 848,
            toSec: 940,
        });
    });

    it('последний кусок — до конца записи без запаса', () => {
        expect(tailRange({ fromSec: 2700, toSec: 2943 }, 200, 2943)).toEqual({
            fromSec: 2898,
            toSec: 2943,
        });
    });

    it('покрыто меньше 2 с — от начала куска', () => {
        expect(tailRange({ fromSec: 300, toSec: 610 }, 1, 900).fromSec).toBe(
            300,
        );
    });
});

describe('mergeTailSegments', () => {
    it('сегменты хвоста сдвигаются на его начало', () => {
        const merged = mergeTailSegments(
            [segment(250, 262, 'до обрыва')],
            [segment(5, 9, 'после обрыва'), segment(30.5, 40, 'дальше')],
            260,
            262,
        );
        expect(merged).toEqual([
            segment(250, 262, 'до обрыва'),
            segment(265, 269, 'после обрыва'),
            segment(290.5, 300, 'дальше'),
        ]);
    });

    it('повтор на стыке убран, сегменты целиком внутри покрытого отброшены', () => {
        const merged = mergeTailSegments(
            [segment(250, 262, 'мы обсудили цену и сроки поставки')],
            [
                segment(0, 1.5, 'поставки'),
                segment(0.5, 3, 'цену и сроки поставки до конца месяца'),
            ],
            260,
            262,
        );
        expect(merged.map(item => item.text)).toEqual([
            'мы обсудили',
            'цену и сроки поставки до конца месяца',
        ]);
    });

    it('хвост пуст — родитель без изменений', () => {
        const parent = [segment(1, 2, 'а')];
        expect(mergeTailSegments(parent, [], 0, 2)).toEqual(parent);
    });

    it('сегменты из запаса следующего куска склейка отбрасывает', () => {
        // Кусок 1: 0–310, кусок 2: 300–610, граница зон — 305 с.
        const merged = mergeTailSegments(
            [segment(250, 262, 'до обрыва')],
            [segment(5, 30, 'потерянный хвост'), segment(60, 70, 'чужая зона')],
            260,
            262,
        );
        const result = stitchChunkTranscripts([
            { startSec: 0, endSec: 310, text: '', segments: merged },
            {
                startSec: 300,
                endSec: 610,
                text: 'чужая зона своя',
                segments: [segment(20, 30, 'чужая зона своя')],
            },
        ]);
        expect(result.text).toBe('до обрыва потерянный хвост чужая зона своя');
    });
});

describe('countWords / residualLoss', () => {
    it('считает слова сегментов', () => {
        expect(
            countWords([segment(0, 1, 'раз два'), segment(1, 2, ' три ')]),
        ).toBe(3);
        expect(countWords(null)).toBe(0);
    });

    it('остаток потери: меньше порога — 0, больше — секунды', () => {
        expect(residualLoss(310, [segment(0, 300, 'а')])).toBe(0);
        expect(residualLoss(310, [segment(0, 250, 'а')])).toBe(60);
    });
});
