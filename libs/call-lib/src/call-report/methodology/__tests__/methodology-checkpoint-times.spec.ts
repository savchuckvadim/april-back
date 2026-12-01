import type { TranscriptSegment } from '../../../transcription/types/transcript-segment.types';
import {
    placeCheckpointTimes,
    type CheckpointPlaceFields,
} from '../methodology-checkpoint-times';

const segment = (
    startSec: number,
    endSec: number,
    text: string,
): TranscriptSegment => ({ startSec, endSec, speaker: 'unknown', text });

/**
 * Звонок на 1309 секунд: реплики у меток [05:41], [06:43], [11:33] и
 * [21:26] — те, где модель 01.12.2026 вернула 5, 6, 1133 и 2126 секунд.
 */
const SEGMENTS: TranscriptSegment[] = [
    segment(12.2, 18.9, 'Добрый день, компания Гарант, меня зовут Ирина.'),
    segment(341.4, 347.9, 'Итак, вам важны практика и формы документов.'),
    segment(348.3, 352.1, 'Да, именно так, формы нужны каждый день.'),
    segment(
        403.2,
        409.6,
        'Давайте покажу, как устроена проверка контрагентов.',
    ),
    segment(693.0, 700.6, 'Сколько человек будет работать в системе?'),
    segment(1286.4, 1290.5, 'Тогда созвонимся в четверг в одиннадцать.'),
];

type Checkpoint = CheckpointPlaceFields & { code: string };

const model = (
    code: string,
    quote: string | null,
    startSec: number | null,
    endSec: number | null = null,
): Checkpoint => ({ code, source: 'model', quote, startSec, endSec });

/**
 * Время пунктов методики ставит код по цитате: секунды модели не
 * используются ни как время, ни как подсказка.
 */
describe('placeCheckpointTimes — время пунктов методики по цитате', () => {
    it('выдуманные секунды модели заменяются временем найденной реплики', () => {
        const placed = placeCheckpointTimes(
            [
                model('needs', 'Итак, вам важны практика и формы', 5, 6),
                model('demo', 'Давайте покажу, как устроена проверка', 6),
                model('team', 'Сколько человек будет работать', 1133, 1140),
                model('step', 'созвонимся в четверг в одиннадцать', 2126),
            ],
            SEGMENTS,
        );

        expect(placed).toEqual([
            model('needs', 'Итак, вам важны практика и формы', 341, 348),
            model('demo', 'Давайте покажу, как устроена проверка', 403, 410),
            model('team', 'Сколько человек будет работать', 693, 701),
            model('step', 'созвонимся в четверг в одиннадцать', 1286, 1291),
        ]);
    });

    it('верное время модели не важно: место всё равно по цитате', () => {
        const [placed] = placeCheckpointTimes(
            [model('needs', 'вам важны практика и формы документов', 341, 341)],
            SEGMENTS,
        );

        expect(placed).toMatchObject({ startSec: 341, endSec: 348 });
    });

    it('цитата на две реплики — от начала первой до конца второй', () => {
        const [placed] = placeCheckpointTimes(
            [
                model(
                    'needs',
                    'формы документов. — Да, именно так, формы нужны',
                    12,
                ),
            ],
            SEGMENTS,
        );

        expect(placed).toMatchObject({ startSec: 341, endSec: 352 });
    });

    it('цитата не нашлась — времени нет, хотя модель его назвала', () => {
        const [placed] = placeCheckpointTimes(
            [model('price', 'это для нас слишком дорого', 120, 130)],
            SEGMENTS,
        );

        expect(placed).toMatchObject({ startSec: null, endSec: null });
    });

    it('цитаты нет или она пустая — времени нет', () => {
        const placed = placeCheckpointTimes(
            [
                model('a', null, 42, 47),
                model('b', '   ', 42),
                model('c', 'Нет', 9),
            ],
            SEGMENTS,
        );

        expect(placed.map(item => [item.startSec, item.endSec])).toEqual([
            [null, null],
            [null, null],
            [null, null],
        ]);
    });

    it('расшифровка без реплик — времени нет ни у одного пункта модели', () => {
        const checkpoints = [model('needs', 'Итак, вам важны практика', 341)];

        expect(placeCheckpointTimes(checkpoints, null)[0]).toMatchObject({
            startSec: null,
            endSec: null,
        });
        expect(placeCheckpointTimes(checkpoints, [])[0]).toMatchObject({
            startSec: null,
            endSec: null,
        });
    });

    it('пункт правила кода не меняется', () => {
        const rule: Checkpoint = {
            code: 'pres.spirals_min',
            source: 'rule',
            quote: null,
            startSec: null,
            endSec: null,
        };

        const [placed] = placeCheckpointTimes([rule], SEGMENTS);

        expect(placed).toBe(rule);
    });

    it('остальные поля пункта сохраняются', () => {
        const [placed] = placeCheckpointTimes(
            [model('demo', 'как устроена проверка контрагентов', 1)],
            SEGMENTS,
        );

        expect(placed).toEqual({
            code: 'demo',
            source: 'model',
            quote: 'как устроена проверка контрагентов',
            startSec: 403,
            endSec: 410,
        });
    });
});
