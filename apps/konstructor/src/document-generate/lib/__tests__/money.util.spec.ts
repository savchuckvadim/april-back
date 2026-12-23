import { roundMoney } from '../money.util';

describe('roundMoney: деньги до копеек, половина копейки вверх', () => {
    it('хвост плавающей точки после сложения уходит', () => {
        expect(roundMoney(64814.399999999994)).toBe(64814.4);
        expect(roundMoney(21604.8 + 43209.6)).toBe(64814.4);
        expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    });

    it('половина копейки идёт вверх, даже если в двоичной записи она чуть меньше', () => {
        expect(roundMoney(1.005)).toBe(1.01);
        expect(roundMoney(2.675)).toBe(2.68);
        expect(roundMoney(0.125)).toBe(0.13);
        expect(roundMoney(1234.565)).toBe(1234.57);
    });

    it('меньше половины копейки отбрасывается', () => {
        expect(roundMoney(1.0049)).toBe(1);
        expect(roundMoney(99.994)).toBe(99.99);
    });

    it('копеечная сумма и целые рубли не меняются', () => {
        expect(roundMoney(216048)).toBe(216048);
        expect(roundMoney(2592576)).toBe(2592576);
        expect(roundMoney(64814.4)).toBe(64814.4);
        expect(roundMoney(0)).toBe(0);
    });

    it('отрицательная сумма округляется от нуля, минус ноль не появляется', () => {
        expect(roundMoney(-1.005)).toBe(-1.01);
        expect(roundMoney(-64814.399999999994)).toBe(-64814.4);
        expect(Object.is(roundMoney(-0.001), 0)).toBe(true);
    });

    it('экспоненциальная запись и не число', () => {
        expect(roundMoney(1e-7)).toBe(0);
        expect(roundMoney(1e21)).toBe(1e21);
        expect(roundMoney(Number.NaN)).toBe(0);
        expect(roundMoney(Number.POSITIVE_INFINITY)).toBe(0);
    });
});
