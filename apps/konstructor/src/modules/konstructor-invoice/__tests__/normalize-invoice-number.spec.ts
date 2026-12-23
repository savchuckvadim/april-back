import {
    longestDigitGroup,
    normalizeInvoiceNumber,
} from '../lib/normalize-invoice-number';

describe('normalizeInvoiceNumber', () => {
    const same = (left: string, right: string) =>
        expect(normalizeInvoiceNumber(left)).toBe(
            normalizeInvoiceNumber(right),
        );

    it('регистр, пробелы по краям и вокруг дефиса, вид тире', () => {
        same('г1-15', 'Г1-15');
        same(' Г1 - 15 ', 'Г1-15');
        same('Г1 –15', 'Г1-15');
        same('112—6813', '112-6813');
        same('112\u2212' + '6813', '112-6813');
    });

    it('похожие буквы кириллицы и латиницы — одна буква, в любом префиксе', () => {
        // «СТ» кириллицей и «CT» латиницей
        same('СТ-15', 'CT-15');
        same('ст-15', 'CT-15');
        same('АВЕКМНОРСТХ-1', 'ABEKMHOPCTX-1');
        same('Кр-7', 'KP-7');
    });

    it('разные номера остаются разными', () => {
        const differ = (left: string, right: string) =>
            expect(normalizeInvoiceNumber(left)).not.toBe(
                normalizeInvoiceNumber(right),
            );
        // П и P — разные буквы
        differ('КП-15', 'KP-15');
        differ('Г1-15', 'Г1-16');
        differ('Г1-15', 'Г115');
        differ('112-6813', '112-6813-1');
    });

    it('цифры не меняются, пустое — пустая строка', () => {
        expect(normalizeInvoiceNumber('Г1-0015')).toBe('Г1-0015');
        expect(normalizeInvoiceNumber(null)).toBe('');
        expect(normalizeInvoiceNumber(undefined)).toBe('');
    });
});

describe('longestDigitGroup', () => {
    it('самая длинная группа цифр, из равных — первая; без цифр — пусто', () => {
        expect(longestDigitGroup('Г1-15')).toBe('15');
        expect(longestDigitGroup('112-6813-1')).toBe('6813');
        expect(longestDigitGroup('15/12')).toBe('15');
        expect(longestDigitGroup('ABC')).toBe('');
    });
});
