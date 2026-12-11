import { DadataValidationError } from '../dadata.errors';
import {
    assertBic,
    assertInn,
    assertKpp,
    assertOgrn,
} from '../dadata.validators';

describe('валидация идентификаторов', () => {
    it('ИНН: 10 и 12 цифр, пробелы убираются', () => {
        expect(assertInn('7707083893')).toBe('7707083893');
        expect(assertInn(' 7707 083893 ')).toBe('7707083893');
        expect(assertInn('784806113663')).toBe('784806113663');
    });

    it.each(['', '123', '77070838931', 'abcdefghij', '77070838#3'])(
        'ИНН «%s» отклоняется',
        value => {
            expect(() => assertInn(value)).toThrow(DadataValidationError);
        },
    );

    it('ОГРН 13/15 цифр', () => {
        expect(assertOgrn('1157746078984')).toBe('1157746078984');
        expect(assertOgrn('304784813100011')).toBe('304784813100011');
        expect(() => assertOgrn('12345')).toThrow(DadataValidationError);
    });

    it('БИК и КПП ровно 9 цифр', () => {
        expect(assertBic('044525225')).toBe('044525225');
        expect(() => assertBic('04452522')).toThrow(DadataValidationError);
        expect(() => assertBic('04452522a')).toThrow(DadataValidationError);
        expect(assertKpp('773601001')).toBe('773601001');
        expect(() => assertKpp('1')).toThrow(DadataValidationError);
    });
});
