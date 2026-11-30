import { parseTranscriptionDurationSec } from '../lib/transcription-duration.util';

/**
 * Длительность записи из колонки `duration` (строка секунд) → число. Всё, что
 * не положительное число секунд, — null.
 */
describe('parseTranscriptionDurationSec', () => {
    it('целое число секунд', () => {
        expect(parseTranscriptionDurationSec('700')).toBe(700);
    });

    it('десятичное число секунд', () => {
        expect(parseTranscriptionDurationSec('12.5')).toBe(12.5);
    });

    it('пробелы вокруг числа не мешают', () => {
        expect(parseTranscriptionDurationSec(' 45 ')).toBe(45);
    });

    it('нет значения — null', () => {
        expect(parseTranscriptionDurationSec(null)).toBeNull();
        expect(parseTranscriptionDurationSec(undefined)).toBeNull();
        expect(parseTranscriptionDurationSec('')).toBeNull();
        expect(parseTranscriptionDurationSec('   ')).toBeNull();
    });

    it('мусор — null', () => {
        for (const raw of [
            'abc',
            '12 мин',
            '1e3',
            '0x10',
            '12,5',
            '1.',
            '.5',
            'NaN',
            'Infinity',
            '1 2',
        ]) {
            expect(parseTranscriptionDurationSec(raw)).toBeNull();
        }
    });

    it('отрицательное и нуль — null', () => {
        expect(parseTranscriptionDurationSec('-5')).toBeNull();
        expect(parseTranscriptionDurationSec('0')).toBeNull();
        expect(parseTranscriptionDurationSec('0.0')).toBeNull();
    });
});
