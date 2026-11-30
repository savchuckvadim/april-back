import { CONVERSATION_SEPARATOR_UNKNOWN_GAP } from '../conversation.const';
import {
    conversationGapMinutes,
    conversationGapSec,
    conversationTimeMs,
    roundConversationSec,
} from '../conversation-gap.util';
import { buildConversationSeparator } from '../conversation-separator.util';
import { at } from './conversation.fixture';

describe('conversationGapSec', () => {
    it('секунды между концом предыдущей записи и началом следующей', () => {
        expect(conversationGapSec(at(0), 100, at(400))).toBe(300);
    });

    it('наложение — отрицательное число (не обрезается)', () => {
        expect(conversationGapSec(at(0), 100, at(70))).toBe(-30);
    });

    it('нет одной из дат или Invalid Date — null', () => {
        expect(conversationGapSec(null, 100, at(400))).toBeNull();
        expect(conversationGapSec(at(0), 100, null)).toBeNull();
        expect(conversationGapSec(at(0), 100, new Date('нет'))).toBeNull();
    });

    it('округляет до сотых', () => {
        const start = new Date(0);
        const next = new Date(10_006);

        expect(conversationGapSec(start, 0, next)).toBe(10.01);
    });
});

describe('conversationGapMinutes', () => {
    it.each([
        [null, null],
        [Number.NaN, null],
        [0, 0],
        [59.99, 0],
        [60, 1],
        [60.01, 2],
        [120, 2],
        [121, 3],
        [1800, 30],
    ])('пауза %p с → %p мин', (gapSec, minutes) => {
        expect(conversationGapMinutes(gapSec)).toBe(minutes);
    });
});

describe('conversationTimeMs и roundConversationSec', () => {
    it('время даты; нет даты или не дата — null', () => {
        expect(conversationTimeMs(new Date(5))).toBe(5);
        expect(conversationTimeMs(null)).toBeNull();
        expect(conversationTimeMs(new Date('нет'))).toBeNull();
        expect(conversationTimeMs('2026-01-01' as unknown as Date)).toBeNull();
    });

    it('секунды — до сотых', () => {
        expect(roundConversationSec(1.006)).toBe(1.01);
        expect(roundConversationSec(10)).toBe(10);
        expect(roundConversationSec(0.333)).toBe(0.33);
    });
});

describe('buildConversationSeparator', () => {
    it('разделитель без метки времени и без слов реплики', () => {
        for (const gap of [null, 0, 30, 60, 3600]) {
            const text = buildConversationSeparator(gap);

            expect(text.startsWith('— ')).toBe(true);
            expect(text.endsWith(' —')).toBe(true);
            expect(text).not.toMatch(/\[\d/);
            expect(text).not.toContain('\n');
        }
        expect(buildConversationSeparator(null)).toBe(
            CONVERSATION_SEPARATOR_UNKNOWN_GAP,
        );
    });

    it('минуты вверх', () => {
        expect(buildConversationSeparator(60)).toBe(
            '— связь прервалась; следующая запись началась через 1 мин —',
        );
        expect(buildConversationSeparator(61)).toBe(
            '— связь прервалась; следующая запись началась через 2 мин —',
        );
    });
});
