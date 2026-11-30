import { parseRecordParam } from '../call-page-audio-record.util';

describe('parseRecordParam', () => {
    it('параметра нет — undefined (звук записи, чья ссылка)', () => {
        expect(parseRecordParam(undefined)).toBeUndefined();
    });

    it.each([
        ['1', 1],
        ['2', 2],
        ['10', 10],
    ])('«%s» — порядковый номер %d', (raw, order) => {
        expect(parseRecordParam(raw)).toBe(order);
    });

    it.each([
        ['ноль', '0'],
        ['минус', '-1'],
        ['дробь', '1.5'],
        ['строка', 'abc'],
        ['пусто', ''],
        ['пробел', ' 2'],
        ['ведущий нуль', '01'],
        ['плюс', '+2'],
        ['экспонента', '1e1'],
        ['слишком длинное', '12345678901234567890'],
    ])('%s — негодный номер (null)', (_title, raw) => {
        expect(parseRecordParam(raw)).toBeNull();
    });

    it('параметр повторён (массив) — негодный номер', () => {
        expect(parseRecordParam(['1', '2'])).toBeNull();
    });
});
