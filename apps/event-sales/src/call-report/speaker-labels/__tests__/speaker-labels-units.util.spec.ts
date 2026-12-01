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
