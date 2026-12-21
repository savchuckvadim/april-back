import {
    a1ColumnFrom,
    a1RowSpan,
    a1Rows,
    columnLetter,
    quoteSheetName,
} from '../lib/a1-notation.util';

describe('A1-нотация', () => {
    it('имя листа всегда в кавычках, апостроф удваивается', () => {
        expect(quoteSheetName('April: данные')).toBe("'April: данные'");
        expect(quoteSheetName("Jon's Data")).toBe("'Jon''s Data'");
        expect(quoteSheetName("''")).toBe("''''''");
    });

    it.each([
        [0, 'A'],
        [1, 'B'],
        [25, 'Z'],
        [26, 'AA'],
        [27, 'AB'],
        [51, 'AZ'],
        [52, 'BA'],
        [701, 'ZZ'],
        [702, 'AAA'],
    ])('колонка %i → %s', (index, letters) => {
        expect(columnLetter(index)).toBe(letters);
    });

    it('неверный индекс — ошибка', () => {
        expect(() => columnLetter(-1)).toThrow(RangeError);
        expect(() => columnLetter(1.5)).toThrow(RangeError);
    });

    it('диапазоны строк, колонки и отрезка строки', () => {
        expect(a1Rows('April: данные', 1, 2)).toBe("'April: данные'!1:2");
        expect(a1ColumnFrom("Jon's", 0, 3)).toBe("'Jon''s'!A3:A");
        expect(a1RowSpan('Лист', 5, 0, 27)).toBe("'Лист'!A5:AB5");
    });
});
