import type { ProductRowDto } from '../../dto/product-row/product-row.dto';
import { CONTRACT_CODE } from '../../type/contract.type';
import {
    isLicenceRow,
    productTermOf,
    termMonthSum,
} from '../product-term.util';

describe('срок покупки', () => {
    it.each([
        ['4 лицензии на два года', 4, 24, true, { count: 4, months: 24 }],
        ['лицензия на год', 1, 12, true, { count: 1, months: 12 }],
        ['лицензия без своего срока', 9, 1, true, { count: 1, months: 9 }],
        ['услуги на 5 месяцев', 5, 1, false, { count: 1, months: 5 }],
        ['2 абонемента на полгода', 2, 6, false, { count: 1, months: 12 }],
    ])('%s', (_title, quantity, unitMonths, isLicence, term) => {
        expect(productTermOf(quantity, unitMonths, isLicence)).toEqual(term);
    });

    it('месяц × срок даёт сумму; без срока — ноль', () => {
        expect(termMonthSum(16076585.28, { count: 4, months: 24 })).toBe(
            669857.72,
        );
        expect(termMonthSum(100, { count: 1, months: 0 })).toBe(0);
    });

    it('лицензия узнаётся по коду договора в продукте строки', () => {
        const row = (code?: string) =>
            ({ product: { contract: { code } } }) as unknown as ProductRowDto;
        expect(isLicenceRow(row(CONTRACT_CODE.LIC24))).toBe(true);
        expect(isLicenceRow(row(CONTRACT_CODE.ABON12))).toBe(false);
        expect(isLicenceRow(row())).toBe(false);
        expect(isLicenceRow({} as ProductRowDto)).toBe(false);
    });
});
