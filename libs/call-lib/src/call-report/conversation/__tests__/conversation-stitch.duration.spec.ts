import { CONVERSATION_SEPARATOR_UNKNOWN_GAP } from '../conversation.const';
import { stitchConversation } from '../conversation-stitch.util';
import { at, seg, source } from './conversation.fixture';

describe('stitchConversation: длительность записи', () => {
    const run = (over: Parameters<typeof source>[1]) =>
        stitchConversation([source(1, over)]).records[0].durationSec;

    it('длительность по телефонии важнее сегментов', () => {
        expect(
            run({ durationSec: 300, segments: [seg(0, 200, 'unknown', 'a')] }),
        ).toBe(300);
    });

    it('без телефонии — конец последнего сегмента', () => {
        expect(
            run({
                durationSec: null,
                segments: [
                    seg(0, 10, 'unknown', 'a'),
                    seg(10, 77.5, 'unknown', 'b'),
                ],
            }),
        ).toBe(77.5);
    });

    it('нулевая или отрицательная телефония не считается — берётся последний сегмент', () => {
        const segments = [seg(0, 42, 'unknown', 'a')];

        expect(run({ durationSec: 0, segments })).toBe(42);
        expect(run({ durationSec: -5, segments })).toBe(42);
        expect(run({ durationSec: Number.NaN, segments })).toBe(42);
    });

    it('нет ни телефонии, ни сегментов — 0', () => {
        expect(run({ durationSec: null, segments: null })).toBe(0);
        expect(run({ durationSec: null, segments: [] })).toBe(0);
        expect(run({ durationSec: 0, segments: null })).toBe(0);
    });
});

describe('stitchConversation: запись без сегментов', () => {
    it('сегментов нет, текст — тексты записей как есть через разделитель', () => {
        const result = stitchConversation([
            source(1, {
                startedAt: at(0),
                durationSec: 100,
                text: 'Алло, добрый день. Связь',
                segments: null,
            }),
            source(2, {
                startedAt: at(100 + 300),
                durationSec: 60,
                text: 'Продолжаю.',
                segments: [seg(0, 5, 'manager', 'Продолжаю.')],
            }),
        ]);

        expect(result.segments).toBeNull();
        expect(result.text).toBe(
            'Алло, добрый день. Связь\n— связь прервалась; следующая запись началась через 5 мин —\nПродолжаю.',
        );
        expect(result.records.map(r => r.offsetSec)).toEqual([0, 100]);
        expect(result.durationSec).toBe(160);
    });

    it('пустой список сегментов — как их отсутствие', () => {
        const result = stitchConversation([
            source(1, {
                durationSec: 10,
                segments: [seg(0, 5, 'unknown', 'a')],
            }),
            source(2, { durationSec: 10, segments: [], text: 'вторая' }),
        ]);

        expect(result.segments).toBeNull();
        expect(result.text).toBe(
            `текст записи 1\n${CONVERSATION_SEPARATOR_UNKNOWN_GAP}\nвторая`,
        );
    });
});
