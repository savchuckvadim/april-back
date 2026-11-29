import { CONTRACT_LTYPE } from '../../type/contract.type';
import {
    getContractTaxTexts,
    TAX_BASIS_EXEMPT,
    TAX_BASIS_LICENSE,
    TAX_BASIS_PAYER,
    TAX_NOTE_NO_TAX,
} from '../contract-tax-text.util';
import { formatRuble } from '../rubles.util';
import { TAX_RATE_LABEL, taxIncludedIn } from '../tax.util';

const input = (
    withTax: boolean,
    contractType?: CONTRACT_LTYPE,
    monthSum = 56486.66,
) => ({
    withTax,
    contractType,
    monthSum,
    taxSum: '32278.09',
    taxSumString:
        '(Тридцать две тысячи двести семьдесят восемь рублей 09 копеек)',
});

describe('getContractTaxTexts', () => {
    it('ставка НДС одна на договор, счёт и КП: 5%', () => {
        expect(TAX_RATE_LABEL).toBe('5%');
        // 105 ₽ с НДС содержат 5 ₽ налога
        expect(taxIncludedIn(105)).toBe(5);
        expect(taxIncludedIn(56486.66)).toBe(2689.84);
    });

    it('поставщик без НДС, услуги: пункт 4.4 и фраза после суммы — «без НДС»', () => {
        const texts = getContractTaxTexts(input(false, CONTRACT_LTYPE.SERVICE));

        expect(texts.with_tax).toBe(false);
        expect(texts.tax_clause).toBe(
            'Оплата услуг производится без учета НДС в соответствии с абз. 3 п. 1 ст. 145 НК РФ.',
        );
        expect(texts.tax_clause).toBe(
            `Оплата услуг производится ${TAX_BASIS_EXEMPT}.`,
        );
        expect(texts.tax_note).toBe(TAX_NOTE_NO_TAX);
        expect(texts.tax_note).toBe('без налога на добавленную стоимость');
        expect(texts.tax_note_month).toBe(TAX_NOTE_NO_TAX);
        expect(texts.tax_sum_month).toBe('');
        expect(texts.tax_sum_month_string).toBe('');
    });

    it('поставщик на НДС, услуги: «в т.ч. НДС 5%» с суммой налога', () => {
        const texts = getContractTaxTexts(input(true, CONTRACT_LTYPE.SERVICE));

        expect(texts.with_tax).toBe(true);
        expect(texts.tax_clause).toBe(
            `Оплата услуг производится ${TAX_BASIS_PAYER}.`,
        );
        expect(texts.tax_note).toBe(
            'в т.ч. НДС 5% — 32278.09 (Тридцать две тысячи двести семьдесят восемь рублей 09 копеек)',
        );
        // налог в месяце считается от суммы за месяц
        expect(texts.tax_sum_month).toBe('2689.84');
        expect(texts.tax_sum_month_string).toBe(`(${formatRuble(2689.84)})`);
        expect(texts.tax_note_month).toBe(
            `в т.ч. НДС 5% — 2689.84 (${formatRuble(2689.84)})`,
        );
    });

    it('лицензия: «без НДС», ссылка на норму не подставляется', () => {
        const texts = getContractTaxTexts(input(false, CONTRACT_LTYPE.LIC));

        expect(texts.tax_clause).toBe(
            `Оплата производится ${TAX_BASIS_LICENSE}.`,
        );
        expect(texts.tax_clause).not.toContain('145');
        expect(texts.tax_note).toBe(TAX_NOTE_NO_TAX);
    });

    it('абонемент поставщика на НДС: с НДС, подпись без слова «услуг»', () => {
        const texts = getContractTaxTexts(input(true, CONTRACT_LTYPE.ABON));

        expect(texts.with_tax).toBe(true);
        expect(texts.tax_clause).toBe(
            `Оплата производится ${TAX_BASIS_PAYER}.`,
        );
    });
});
