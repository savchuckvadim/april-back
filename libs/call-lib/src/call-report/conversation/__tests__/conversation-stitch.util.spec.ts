import { renderTranscriptWithTimecodes } from '../../../transcription/types/transcript-segment.types';
import {
    CONVERSATION_SEPARATOR_UNDER_MINUTE,
    CONVERSATION_SEPARATOR_UNKNOWN_GAP,
} from '../conversation.const';
import { stitchConversation } from '../conversation-stitch.util';
import { at, seg, source } from './conversation.fixture';

const SEPARATOR_4_MIN =
    '— связь прервалась; следующая запись началась через 4 мин —';

/** Первая запись: 5 минут 10 секунд, оборвалась на «Связь пропала». */
const first = () =>
    source(11, {
        startedAt: at(0),
        durationSec: 310,
        segments: [
            seg(0, 4, 'manager', 'Здравствуйте, это Иван.'),
            seg(300, 310, 'client', 'Алло? Связь пропала'),
        ],
    });

/** Вторая запись: началась через 4 минуты после конца первой. */
const second = () =>
    source(12, {
        startedAt: at(310 + 240),
        durationSec: 120,
        segments: [
            seg(0, 3, 'manager', 'Это снова Иван, связь прервалась.'),
            seg(60, 64, 'client', 'Да, слушаю.'),
        ],
    });

describe('stitchConversation: записи с сегментами', () => {
    it('две записи: сдвиг сегментов, места записей, длительность и разделитель', () => {
        const result = stitchConversation([first(), second()]);

        expect(result.records).toEqual([
            {
                order: 1,
                transcriptionId: 11,
                activityId: 'act-11',
                offsetSec: 0,
                durationSec: 310,
                gapSec: null,
            },
            {
                order: 2,
                transcriptionId: 12,
                activityId: 'act-12',
                offsetSec: 310,
                durationSec: 120,
                gapSec: 240,
            },
        ]);
        expect(result.durationSec).toBe(430);
        expect(result.segments).toEqual([
            seg(0, 4, 'manager', 'Здравствуйте, это Иван.'),
            seg(300, 310, 'client', 'Алло? Связь пропала'),
            seg(310, 313, 'manager', 'Это снова Иван, связь прервалась.'),
            seg(370, 374, 'client', 'Да, слушаю.'),
        ]);
        expect(result.text).toBe(
            [
                '[00:00] Менеджер: Здравствуйте, это Иван.',
                '[05:00] Клиент: Алло? Связь пропала',
                SEPARATOR_4_MIN,
                '[05:10] Менеджер: Это снова Иван, связь прервалась.',
                '[06:10] Клиент: Да, слушаю.',
            ].join('\n'),
        );
    });

    it('метки второй записи продолжают ось первой: после 05:10 она начинается с [05:10]', () => {
        const { text } = stitchConversation([first(), second()]);
        const lines = text.split('\n');

        expect(lines[1]).toMatch(/^\[05:00\]/);
        expect(lines[3]).toMatch(/^\[05:10\]/);
        expect(lines.filter(line => line.startsWith('['))).toHaveLength(4);
    });

    it('текст — renderTranscriptWithTimecodes по сдвинутым сегментам, разделитель без метки', () => {
        const result = stitchConversation([first(), second()]);
        const rendered = renderTranscriptWithTimecodes(result.segments ?? []);

        expect(result.text.split('\n').filter(l => l.startsWith('['))).toEqual(
            rendered.split('\n'),
        );
        expect(
            result.text.split('\n').filter(line => !line.startsWith('[')),
        ).toEqual([SEPARATOR_4_MIN]);
    });

    it('три записи: порядок, накопленный сдвиг, длительность по последнему сегменту, паузы', () => {
        const third = source(13, {
            startedAt: at(550 + 120 + 30),
            durationSec: null,
            segments: [
                seg(0, 10, 'manager', 'Продолжим.'),
                seg(20, 25, 'client', 'Да.'),
            ],
        });
        const result = stitchConversation([first(), second(), third]);

        expect(result.records.map(r => r.order)).toEqual([1, 2, 3]);
        expect(result.records.map(r => r.offsetSec)).toEqual([0, 310, 430]);
        expect(result.records.map(r => r.durationSec)).toEqual([310, 120, 25]);
        expect(result.records.map(r => r.gapSec)).toEqual([null, 240, 30]);
        expect(result.durationSec).toBe(455);
        expect(result.segments?.map(s => s.startSec)).toEqual([
            0, 300, 310, 370, 430, 450,
        ]);
        expect(result.text.split('\n')).toEqual([
            '[00:00] Менеджер: Здравствуйте, это Иван.',
            '[05:00] Клиент: Алло? Связь пропала',
            SEPARATOR_4_MIN,
            '[05:10] Менеджер: Это снова Иван, связь прервалась.',
            '[06:10] Клиент: Да, слушаю.',
            CONVERSATION_SEPARATOR_UNDER_MINUTE,
            '[07:10] Менеджер: Продолжим.',
            '[07:30] Клиент: Да.',
        ]);
    });

    it('сдвиг округляется до сотых секунды, остальные поля сегмента сохраняются', () => {
        const a = source(1, {
            startedAt: at(0),
            durationSec: 100,
            segments: [seg(0, 1, 'manager', 'раз')],
        });
        const b = source(2, {
            startedAt: at(200),
            durationSec: 50,
            segments: [seg(1.234, 2.5678, 'unknown', 'два')],
        });
        const result = stitchConversation([a, b]);

        expect(result.segments?.[1]).toEqual(
            seg(101.23, 102.57, 'unknown', 'два'),
        );
    });

    it('входные записи и сегменты не меняются', () => {
        const records = [first(), second()];
        const snapshot = JSON.stringify(records);
        stitchConversation(records);

        expect(JSON.stringify(records)).toBe(snapshot);
    });
});

describe('stitchConversation: разделитель и пауза между записями', () => {
    /** Две записи по 10 секунд; вторая начинается через `gap` секунд после конца первой. */
    const withGap = (gap: number | null) =>
        stitchConversation([
            source(1, {
                startedAt: at(0),
                durationSec: 10,
                text: 'первая',
            }),
            source(2, {
                startedAt: gap === null ? null : at(10 + gap),
                durationSec: 10,
                text: 'вторая',
            }),
        ]);

    it.each([
        [60, 60, '— связь прервалась; следующая запись началась через 1 мин —'],
        [61, 61, '— связь прервалась; следующая запись началась через 2 мин —'],
        [
            120,
            120,
            '— связь прервалась; следующая запись началась через 2 мин —',
        ],
        [
            1800,
            1800,
            '— связь прервалась; следующая запись началась через 30 мин —',
        ],
    ])('пауза %i с — gapSec %i, разделитель «%s»', (gap, gapSec, separator) => {
        const result = withGap(gap);

        expect(result.records[1].gapSec).toBe(gapSec);
        expect(result.text).toBe(`первая\n${separator}\nвторая`);
    });

    it('меньше минуты и ноль — «меньше чем через минуту»', () => {
        for (const gap of [0, 1, 59]) {
            expect(withGap(gap).text).toBe(
                `первая\n${CONVERSATION_SEPARATOR_UNDER_MINUTE}\nвторая`,
            );
        }
    });

    it('наложение по времени: пауза не меньше 0', () => {
        const result = withGap(-30);

        expect(result.records[1].gapSec).toBe(0);
        expect(result.text).toContain(CONVERSATION_SEPARATOR_UNDER_MINUTE);
    });

    it('нет даты у записи — пауза неизвестна, разделитель без числа', () => {
        const result = withGap(null);

        expect(result.records[1].gapSec).toBeNull();
        expect(result.text).toBe(
            `первая\n${CONVERSATION_SEPARATOR_UNKNOWN_GAP}\nвторая`,
        );
    });

    it('нет даты у предыдущей записи — тоже неизвестна; Invalid Date как нет даты', () => {
        const noDate = stitchConversation([
            source(1, { startedAt: null, durationSec: 10 }),
            source(2, { startedAt: at(100), durationSec: 10 }),
        ]);
        const invalid = stitchConversation([
            source(1, { startedAt: at(0), durationSec: 10 }),
            source(2, { startedAt: new Date('нет'), durationSec: 10 }),
        ]);

        expect(noDate.records[1].gapSec).toBeNull();
        expect(invalid.records[1].gapSec).toBeNull();
    });

    it('конец предыдущей записи считается по взятой при склейке длительности', () => {
        // Телефония не знает длительности, берём конец последнего сегмента: 40 с.
        const result = stitchConversation([
            source(1, {
                startedAt: at(0),
                durationSec: null,
                segments: [seg(0, 40, 'manager', 'раз')],
            }),
            source(2, {
                startedAt: at(40 + 180),
                durationSec: 5,
                segments: [seg(0, 5, 'manager', 'два')],
            }),
        ]);

        expect(result.records[1].gapSec).toBe(180);
    });
});

describe('stitchConversation: граничные случаи', () => {
    it('одна запись: без разделителей, сдвиг 0, пауза null', () => {
        const result = stitchConversation([first()]);

        expect(result.records).toEqual([
            {
                order: 1,
                transcriptionId: 11,
                activityId: 'act-11',
                offsetSec: 0,
                durationSec: 310,
                gapSec: null,
            },
        ]);
        expect(result.durationSec).toBe(310);
        expect(result.text).toBe(
            '[00:00] Менеджер: Здравствуйте, это Иван.\n[05:00] Клиент: Алло? Связь пропала',
        );
        expect(result.segments).toEqual(first().segments);
        expect(result.text).not.toContain('связь прервалась');
    });

    it('одна запись без сегментов — её текст', () => {
        const result = stitchConversation([source(5, { text: 'один абзац' })]);

        expect(result.text).toBe('один абзац');
        expect(result.segments).toBeNull();
        expect(result.durationSec).toBe(0);
    });

    it('пустой вход — RangeError', () => {
        expect(() => stitchConversation([])).toThrow(RangeError);
    });
});
