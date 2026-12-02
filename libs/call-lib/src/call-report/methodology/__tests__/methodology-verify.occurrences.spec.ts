import type { TranscriptSegment } from '../../../transcription/types/transcript-segment.types';
import type { CheckpointResult } from '../methodology-result.types';
import type { MethodologyCheckpoint } from '../methodology.types';
import { checkCheckpointQuotes, speakerVerdictOf } from '../methodology-verify';

const segment = (
    startSec: number,
    speaker: TranscriptSegment['speaker'],
    text: string,
): TranscriptSegment => ({ startSec, endSec: startSec + 3, speaker, text });

/** Менеджер переспросил сумму, клиент подтвердил теми же словами. */
const SEGMENTS: TranscriptSegment[] = [
    segment(0, 'manager', 'Двести тысяч в год?'),
    segment(4, 'client', 'Да, двести тысяч в год.'),
    segment(8, 'manager', 'Отправлю счёт на эту сумму сегодня.'),
    segment(12, 'client', 'Бухгалтерия оплатит до пятницы.'),
    segment(16, 'client', 'Хорошо.'),
    segment(20, 'manager', 'Договорились, жду оплату.'),
    segment(24, 'client', 'Хорошо.'),
    segment(28, 'client', 'Да, конечно.'),
];

const config = (
    code: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title: code,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

const done = (code: string, quote: string): CheckpointResult => ({
    code,
    title: code,
    status: 'done',
    mandatory: true,
    source: 'model',
    quote,
    startSec: null,
    endSec: null,
});

const CLIENT = { subject: 'client' } as const;

const check = (
    checkpoints: MethodologyCheckpoint[],
    results: CheckpointResult[],
) => checkCheckpointQuotes({ checkpoints }, results, SEGMENTS);

/**
 * «Не та сторона» по всем местам цитаты (W2, правка ревью 02.12.2026):
 * спорно, только если ВСЕ места, где звучит цитата, сказаны другой
 * стороной; хоть одно у нужной — вердикта нет. Время пункта по-прежнему
 * ставит самое раннее место (locateQuote не менялся).
 */
describe('checkCheckpointQuotes: сторона по всем местам цитаты', () => {
    it('слова клиента повторяют слова менеджера — у пункта о клиенте не спорно, место для проверки — у клиента', () => {
        const result = check(
            [config('c.agreed', CLIENT)],
            [done('c.agreed', 'двести тысяч в год')],
        );
        expect(result.disputes).toEqual({});
        expect(result.located).toEqual([
            { code: 'c.agreed', quote: 'двести тысяч в год', positions: [1] },
        ]);
    });

    it('фраза у обеих сторон — у пункта о менеджере тоже не спорно', () => {
        const result = check(
            [config('m.price')],
            [done('m.price', 'двести тысяч в год')],
        );
        expect(result.disputes).toEqual({});
        expect(result.located[0]?.positions).toEqual([0]);
    });

    it('фраза только у другой стороны — спорно в обе стороны', () => {
        const result = check(
            [config('m.pay'), config('c.invoice', CLIENT)],
            [
                done('m.pay', 'Бухгалтерия оплатит до пятницы'),
                done('c.invoice', 'Отправлю счёт на эту сумму'),
            ],
        );
        expect(result.disputes).toEqual({
            'm.pay': ['wrong_speaker'],
            'c.invoice': ['wrong_speaker'],
        });
        expect(result.located).toEqual([]);
    });

    it('короткая цитата в нескольких местах: все у другой стороны — спорно; есть у нужной — без вердикта и без места', () => {
        const result = check(
            [config('m.ok'), config('c.ok', CLIENT)],
            [done('m.ok', 'Хорошо'), done('c.ok', 'Хорошо')],
        );
        expect(result.disputes).toEqual({ 'm.ok': ['wrong_speaker'] });
        expect(result.unplaced).toEqual(['c.ok']);
    });

    it('вердикт по местам: хоть одно у нужной стороны — ok; все у другой — wrong; мест нет или сторона неизвестна — unknown', () => {
        expect(speakerVerdictOf(SEGMENTS, [[0], [1]], 'client')).toBe('ok');
        expect(speakerVerdictOf(SEGMENTS, [[0], [1]], 'manager')).toBe('ok');
        expect(speakerVerdictOf(SEGMENTS, [[1], [3]], 'manager')).toBe('wrong');
        expect(speakerVerdictOf(SEGMENTS, [], 'manager')).toBe('unknown');
        expect(speakerVerdictOf(SEGMENTS, [[1], [0, 1]], 'manager')).toBe(
            'unknown',
        );
    });
});

/**
 * Цитата из коротких частей через пропуск (W3): различимой части нет,
 * целиком не нашлась — каждая часть ищется дословно. Нашлись все — цитата
 * есть (не спорно, без одного места); хоть одной нет — «не проверено», а не
 * «цитата не найдена».
 */
describe('checkCheckpointQuotes: цитата из коротких частей', () => {
    it('все части есть — не спорно и не «не проверено», места для проверки моделью нет', () => {
        const result = check(
            [config('c.parts', CLIENT)],
            [done('c.parts', 'Да, конечно … Хорошо')],
        );
        expect(result.disputes).toEqual({});
        expect(result.unchecked).toEqual([]);
        expect(result.unplaced).toEqual(['c.parts']);
        expect(result.located).toEqual([]);
    });

    it('короткой части нет — «не проверено», не «спорно»; тире и «...» — тоже границы частей', () => {
        const result = check(
            [config('c.absent', CLIENT), config('c.dash', CLIENT)],
            [
                done('c.absent', 'Да, конечно... Отлично'),
                done('c.dash', 'Да, конечно — Хорошо'),
            ],
        );
        expect(result.disputes).toEqual({});
        expect(result.unchecked).toEqual(['c.absent']);
        expect(result.unplaced).toEqual(['c.dash']);
    });

    it('различимая часть не нашлась — как раньше «цитата не найдена»', () => {
        const result = check(
            [config('m.invented')],
            [done('m.invented', 'Да … Мы гарантируем скидку навсегда')],
        );
        expect(result.disputes).toEqual({ 'm.invented': ['quote_not_found'] });
    });
});
