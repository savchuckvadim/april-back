import { sumCompanyAmount } from '../company-amount.util';
import { resetRowCounter, row } from './import-row.fixture';

const message = (rowNumber: number, text: string) => ({
    rowNumber,
    level: 'warning',
    message: text,
});

describe('sumCompanyAmount', () => {
    beforeEach(() => {
        resetRowCounter();
    });

    it('складывает суммы всех строк', () => {
        const result = sumCompanyAmount([
            row({ amount: '169387', competitor: 'Первый' }),
            row({ amount: '136884', competitor: 'Второй' }),
            row({ amount: '220093', competitor: 'Третий' }),
        ]);
        expect(result).toEqual({
            amount: 526364,
            currency: 'RUB',
            issues: [],
        });
    });

    it('сумм нет — null и валюта первой строки', () => {
        expect(sumCompanyAmount([row({ currency: 'EUR' }), row({})])).toEqual({
            amount: null,
            currency: 'EUR',
            issues: [],
        });
    });

    it('валюта — первой строки с суммой; другая валюта не входит в итог', () => {
        const result = sumCompanyAmount([
            row({ currency: 'EUR' }),
            row({ amount: '500' }),
            row({
                amount: '1000',
                currency: 'USD',
                fullName: 'Петрова Анна Сергеевна',
            }),
            row({ amount: '700', currency: 'EUR' }),
        ]);
        expect(result).toMatchObject({ amount: 500, currency: 'RUB' });
        expect(result.issues).toEqual([
            message(
                4,
                'Сумма 1 000 USD — в другой валюте, в сумму компании не вошла; у контакта запишем.',
            ),
            // Человека в строке нет — и обещать запись у контакта нельзя.
            message(
                5,
                'Сумма 700 EUR — в другой валюте, в сумму компании не вошла.',
            ),
        ]);
    });

    it('тот же конкурент (без регистра) и та же сумма — складываем с замечанием', () => {
        const result = sumCompanyAmount([
            row({ amount: '100', competitor: 'Система Кадры' }),
            row({ amount: '100', competitor: 'СИСТЕМА КАДРЫ' }),
        ]);
        expect(result.amount).toBe(200);
        expect(result.issues).toEqual([
            message(
                3,
                'Конкурент и сумма те же, что в строке 2, — сложили обе. Если это одна подписка, уберите лишнюю строку из файла.',
            ),
        ]);
    });

    it('та же сумма у другого конкурента — складываем молча', () => {
        const result = sumCompanyAmount([
            row({ amount: '100', competitor: 'Первый' }),
            row({ amount: '100', competitor: 'Второй' }),
        ]);
        expect(result).toMatchObject({ amount: 200, issues: [] });
    });

    it('строка без конкурента с повторной суммой второй раз не складывается', () => {
        const result = sumCompanyAmount([
            row({ amount: '100' }),
            row({ amount: '100' }),
            row({ amount: '50' }),
        ]);
        expect(result.amount).toBe(150);
        expect(result.issues).toEqual([
            message(
                3,
                'Сумма та же, что в строке 2, а конкурента в строке нет — второй раз не сложили.',
            ),
        ]);
    });

    it('порядок строк на итог не влияет: повтор суммы без конкурента — в начале', () => {
        const result = sumCompanyAmount([
            row({ amount: '100' }),
            row({ amount: '100', competitor: 'Система Кадры' }),
        ]);
        expect(result.amount).toBe(100);
        expect(result.issues).toEqual([
            message(
                2,
                'Сумма та же, что в строке 3, а конкурента в строке нет — второй раз не сложили.',
            ),
        ]);
    });

    it('итог округлён до копеек', () => {
        const result = sumCompanyAmount([
            row({ amount: '0,1' }),
            row({ amount: '0,2' }),
        ]);
        expect(result.amount).toBe(0.3);
    });
});
