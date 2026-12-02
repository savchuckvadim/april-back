import type { TranscriptSegment } from '@lib/call-lib';
import { SPEAKER_LABEL_UNIT_MAX_CHARS } from '../speaker-labels.const';
import {
    groupSpeakerLabelUnits,
    isLabelableUnit,
    isWordLevelTranscript,
    unitLabelsToSegments,
} from '../speaker-labels-units.util';
import { unlabelledSegments, wordSegments } from './speaker-labels.fixture';

/**
 * Фразы для разметки: пословная расшифровка склеивается во фразы (одна
 * строка модели — одна фраза), подпись фразы получают все её сегменты.
 */
describe('speaker-labels-units.util', () => {
    describe('isWordLevelTranscript', () => {
        it('сегменты по слову — пословная; фразовые — нет; пусто — нет', () => {
            expect(isWordLevelTranscript(wordSegments(10))).toBe(true);
            expect(isWordLevelTranscript(unlabelledSegments(10))).toBe(false);
            expect(isWordLevelTranscript([])).toBe(false);
        });

        it('порог тот же, что у страницы звонка: медиана 2 слова — пословная, 3 — уже нет (R3a)', () => {
            const ofWords = (words: number): TranscriptSegment[] =>
                Array.from({ length: 3 }, (_, index) => ({
                    startSec: index,
                    endSec: index + 0.5,
                    speaker: 'unknown',
                    text: Array.from({ length: words }, () => 'слово').join(
                        ' ',
                    ),
                }));

            expect(isWordLevelTranscript(ofWords(2))).toBe(true);
            expect(isWordLevelTranscript(ofWords(3))).toBe(false);
        });
    });

    describe('короткие реплики двух сторон (R3c)', () => {
        /** Сегмент со временем и текстом, без точек — как у распознавания. */
        const segment = (
            startSec: number,
            endSec: number,
            text: string,
        ): TranscriptSegment => ({
            startSec,
            endSec,
            speaker: 'unknown',
            text,
        });

        it('«как вас зовут» / «иван» / «очень приятно иван» с паузами меньше секунды — фраза на реплику', () => {
            const units = groupSpeakerLabelUnits([
                segment(0, 1.2, 'как вас зовут'),
                segment(1.5, 1.9, 'иван'),
                segment(2.3, 3.4, 'очень приятно иван'),
            ]);

            // Медиана — 3 слова: расшифровка не пословная, склейки нет.
            expect(units.map(unit => unit.text)).toEqual([
                'как вас зовут',
                'иван',
                'очень приятно иван',
            ]);
        });

        it('ограничение: пословная расшифровка без канала склеивает реплики двух сторон через короткую паузу', () => {
            const words = ['как', 'вас', 'зовут', 'иван'];
            const units = groupSpeakerLabelUnits(
                words.map((word, index) =>
                    segment(index * 0.5, index * 0.5 + 0.25, word),
                ),
            );

            // Вопрос менеджера и ответ клиента — одна фраза (одна подпись):
            // у сегментов нет говорящего, пауза меньше 1,2 с, точки нет.
            expect(units.map(unit => unit.text)).toEqual([
                'как вас зовут иван',
            ]);
        });

        it('наложение речи (сегмент начался до конца предыдущего) — новая фраза (R3b)', () => {
            const units = groupSpeakerLabelUnits([
                segment(0, 1, 'алло'),
                segment(0.6, 1.2, 'да'),
                segment(1.3, 1.6, 'слушаю'),
            ]);

            expect(units.map(unit => [unit.from, unit.to])).toEqual([
                [0, 1],
                [1, 3],
            ]);
        });
    });

    describe('groupSpeakerLabelUnits', () => {
        it('фразовые сегменты не склеиваются: фраза на сегмент', () => {
            const segments = unlabelledSegments(3);

            expect(groupSpeakerLabelUnits(segments)).toEqual(
                segments.map((segment, index) => ({
                    from: index,
                    to: index + 1,
                    startSec: segment.startSec,
                    endSec: segment.endSec,
                    text: segment.text,
                })),
            );
        });

        it('пословная расшифровка склеивается до конца предложения', () => {
            const units = groupSpeakerLabelUnits(wordSegments(8, 4));

            expect(units).toEqual([
                {
                    from: 0,
                    to: 4,
                    startSec: 0,
                    endSec: 1.75,
                    text: 'слово0 слово1 слово2 слово3.',
                },
                {
                    from: 4,
                    to: 8,
                    startSec: 2,
                    endSec: 3.75,
                    text: 'слово4 слово5 слово6 слово7.',
                },
            ]);
        });

        it('пауза длиннее предела, больше 25 слов или 15 секунд — новая фраза', () => {
            const words = wordSegments(40, 1000);
            // Пауза 2 секунды после 10-го слова.
            const paused: TranscriptSegment[] = words.map((segment, index) =>
                index >= 10
                    ? {
                          ...segment,
                          startSec: segment.startSec + 2,
                          endSec: segment.endSec + 2,
                      }
                    : segment,
            );

            const units = groupSpeakerLabelUnits(paused);

            expect(units.map(unit => [unit.from, unit.to])).toEqual([
                [0, 10],
                [10, 35],
                [35, 40],
            ]);
        });

        it('каждый сегмент — ровно в одной фразе, по порядку', () => {
            const units = groupSpeakerLabelUnits(wordSegments(37, 5));

            expect(units[0].from).toBe(0);
            expect(units[units.length - 1].to).toBe(37);
            units.slice(1).forEach((unit, index) => {
                expect(unit.from).toBe(units[index].to);
            });
        });
    });

    it('фраза длиннее предела модели не отдаётся', () => {
        const [long] = groupSpeakerLabelUnits([
            {
                startSec: 0,
                endSec: 600,
                speaker: 'unknown',
                text: 'а'.repeat(SPEAKER_LABEL_UNIT_MAX_CHARS + 1),
            },
        ]);
        const [short] = groupSpeakerLabelUnits(unlabelledSegments(1));

        expect(isLabelableUnit(long)).toBe(false);
        expect(isLabelableUnit(short)).toBe(true);
    });

    it('подпись фразы — всем её сегментам; фраза без подписи — unknown', () => {
        const units = groupSpeakerLabelUnits(wordSegments(8, 4));

        expect(
            unitLabelsToSegments(8, units, unit =>
                unit.from === 0 ? 'client' : undefined,
            ),
        ).toEqual([
            'client',
            'client',
            'client',
            'client',
            'unknown',
            'unknown',
            'unknown',
            'unknown',
        ]);
    });
});
