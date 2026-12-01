import type { TranscriptSegment } from '../../../transcription/types/transcript-segment.types';
import { evidenceIndexOf } from '../transcript-anchor.evidence';
import { locateQuote } from '../transcript-anchor.locate';
import { indexTranscript } from '../transcript-anchor.util';

const segment = (
    startSec: number,
    endSec: number,
    text: string,
): TranscriptSegment => ({ startSec, endSec, speaker: 'unknown', text });

/** Реплики разговора: время — как у распознавателя, с долями секунды. */
const SEGMENTS: TranscriptSegment[] = [
    segment(0.4, 5.1, 'Добрый день, компания Гарант, меня зовут Ирина.'),
    segment(5.6, 9.8, 'Здравствуйте, слушаю вас.'),
    segment(10.2, 16.7, 'Скажите, а какие задачи сейчас у вашей бухгалтерии?'),
    segment(
        17.1,
        23.9,
        'Ну, отчётность, НДС, проверяем контрагентов постоянно.',
    ),
    segment(24.3, 28.0, 'Сколько вас в бухгалтерии?'),
    segment(28.4, 30.2, 'Нас трое, и ещё главный бухгалтер.'),
    segment(
        341.4,
        347.9,
        'Давайте покажу, как устроена проверка контрагентов.',
    ),
    segment(348.3, 352.5, 'Всё-таки ёлки-палки, удобно искать по ситуации!'),
    segment(403.0, 409.6, 'Хорошо, тогда в четверг созвонимся по решению.'),
    segment(410.0, 414.2, 'Сколько вас в бухгалтерии? Спрошу ещё раз.'),
];

const INDEX = evidenceIndexOf(SEGMENTS);
if (INDEX === null) throw new Error('индекс расшифровки не построен');

const locate = (quote: string | null) => locateQuote(INDEX, quote);

/**
 * Место цитаты в расшифровке только по тексту: время — начало первой и
 * конец последней найденной реплики, без секунд модели.
 */
describe('locateQuote — место цитаты по тексту', () => {
    it('цитата дословно — реплика и её время', () => {
        expect(locate('проверяем контрагентов постоянно')).toEqual({
            positions: [3],
            startSec: 17.1,
            endSec: 23.9,
        });
    });

    it('регистр, знаки, кавычки и «ё» не мешают', () => {
        expect(
            locate('«ВСЕ-ТАКИ ЕЛКИ ПАЛКИ… удобно искать по ситуации»'),
        ).toMatchObject({ positions: [7], startSec: 348.3 });
        expect(
            locate('давайте, покажу: как устроена «проверка»!'),
        ).toMatchObject({ positions: [6], startSec: 341.4 });
    });

    it('цитата на стыке двух реплик — начало первой и конец второй', () => {
        expect(
            locate('Сколько вас в бухгалтерии? Нас трое, и ещё главный'),
        ).toEqual({ positions: [4, 5], startSec: 24.3, endSec: 30.2 });
    });

    it('фрагменты через пропуск — от первого до последнего найденного', () => {
        expect(
            locate(
                'Скажите, а какие задачи сейчас… проверяем контрагентов постоянно',
            ),
        ).toEqual({ positions: [2, 3], startSec: 10.2, endSec: 23.9 });
        expect(
            locate('какие задачи сейчас у вашей [...] отчётность, НДС'),
        ).toMatchObject({ positions: [2, 3], startSec: 10.2 });
    });

    it('«вопрос — ответ» с пересказанным ответом — по первому фрагменту', () => {
        expect(
            locate('Какие задачи сейчас у вашей бухгалтерии? — Сдаём отчёты'),
        ).toEqual({ positions: [2], startSec: 10.2, endSec: 16.7 });
    });

    it('короткий первый фрагмент — по первому различимому', () => {
        expect(
            locate('Да… тогда в четверг созвонимся по решению'),
        ).toMatchObject({ positions: [8], startSec: 403 });
    });

    it('начало дословно, дальше пересказ — по начальным словам', () => {
        expect(
            locate('Давайте покажу, как устроена проверка, вам понравится'),
        ).toEqual({ positions: [6], startSec: 341.4, endSec: 347.9 });
    });

    it('совпадений несколько — самое раннее', () => {
        expect(locate('Сколько вас в бухгалтерии?')).toMatchObject({
            positions: [4],
            startSec: 24.3,
        });
    });

    it('цитаты в разговоре нет — null', () => {
        expect(locate('это для нас слишком дорого, не потянем')).toBeNull();
    });

    it('пустая, короткая цитата и заглушка — null', () => {
        expect(locate(null)).toBeNull();
        expect(locate('')).toBeNull();
        expect(locate('   ')).toBeNull();
        expect(locate('Да, хорошо.')).toBeNull();
        expect(locate('Здравствуйте')).toBeNull();
        expect(locate('не было')).toBeNull();
        expect(locate('—')).toBeNull();
    });

    it('у реплик нет времени — null', () => {
        const untimed = indexTranscript([
            {
                index: 0,
                startSec: null,
                endSec: null,
                text: 'Скажите, а какие задачи сейчас у вашей бухгалтерии?',
            },
        ]);
        expect(
            locateQuote(untimed, 'какие задачи сейчас у вашей бухгалтерии'),
        ).toBeNull();
    });
});
