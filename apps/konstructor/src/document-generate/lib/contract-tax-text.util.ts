import { CONTRACT_LTYPE } from '../type/contract.type';
import { formatMoney, formatRuble } from './rubles.util';
import { TAX_RATE_LABEL, taxIncludedIn } from './tax.util';

/**
 * Основание «без НДС» для поставщика, который НДС не платит (освобождение).
 * Текст пункта «Оплата услуг производится без учета НДС в соответствии с абз.
 * 3 п. 1 ст. 145 НК РФ» из договоров бюджетников.
 */
export const TAX_BASIS_EXEMPT =
    'без учета НДС в соответствии с абз. 3 п. 1 ст. 145 НК РФ';

/** Лицензия НДС не включает никогда; ссылку на норму здесь не придумываем. */
export const TAX_BASIS_LICENSE = 'без учета НДС';

/** Основание ставки поставщика-плательщика НДС: то же, что в строке итога счёта. */
export const TAX_BASIS_PAYER = `с учетом НДС ${TAX_RATE_LABEL} на основании подпункта 1 пункта 8 статьи 164 НК РФ`;

/** Фраза после суммы, когда НДС не начисляется. */
export const TAX_NOTE_NO_TAX = 'без налога на добавленную стоимость';

/**
 * Метки договора про НДС. Фразы в шаблонах договоров (.docx) пока набраны
 * текстом: чтобы они зависели от поставщика, в шаблон вставляются эти метки.
 */
export interface ContractTaxTexts {
    /** Налог начисляется: поставщик на НДС и вид договора не лицензия. Для блоков `{#with_tax}…{/with_tax}` и `{^with_tax}…{/with_tax}`. */
    with_tax: boolean;
    /** «5%» */
    tax_rate: string;
    /** Целое предложение пункта про НДС: «Оплата услуг производится без учета НДС в соответствии с абз. 3 п. 1 ст. 145 НК РФ.» */
    tax_clause: string;
    /** Фраза после общей суммы договора: «без налога на добавленную стоимость» либо «в т.ч. НДС 5% — … (…)» */
    tax_note: string;
    /** То же после суммы за месяц (спецификация). */
    tax_note_month: string;
    /** НДС в сумме за месяц цифрами, пусто без НДС */
    tax_sum_month: string;
    /** НДС в сумме за месяц прописью в скобках, пусто без НДС */
    tax_sum_month_string: string;
}

export interface ContractTaxTextInput {
    /** Эффективный признак: `getWithTax(provider, contractType)` */
    withTax: boolean;
    contractType?: CONTRACT_LTYPE;
    /** Сумма за месяц (цена единицы), как она печатается */
    monthSum: number;
    /** НДС общей суммы цифрами и прописью (уже посчитаны итогами) */
    taxSum: string;
    taxSumString: string;
}

const note = (taxSum: string, taxSumString: string): string =>
    `в т.ч. НДС ${TAX_RATE_LABEL} — ${taxSum} ${taxSumString}`;

const clauseSubject = (contractType?: CONTRACT_LTYPE): string =>
    contractType === CONTRACT_LTYPE.SERVICE ? 'Оплата услуг' : 'Оплата';

const clauseBasis = (
    withTax: boolean,
    contractType?: CONTRACT_LTYPE,
): string => {
    if (withTax) return TAX_BASIS_PAYER;
    return contractType === CONTRACT_LTYPE.LIC
        ? TAX_BASIS_LICENSE
        : TAX_BASIS_EXEMPT;
};

export const getContractTaxTexts = (
    input: ContractTaxTextInput,
): ContractTaxTexts => {
    const { withTax, contractType } = input;
    const monthTaxNum = withTax ? taxIncludedIn(input.monthSum) : 0;
    const taxSumMonth = withTax ? formatMoney(monthTaxNum) : '';
    const taxSumMonthString = withTax ? `(${formatRuble(monthTaxNum)})` : '';

    return {
        with_tax: withTax,
        tax_rate: TAX_RATE_LABEL,
        tax_clause: `${clauseSubject(contractType)} производится ${clauseBasis(withTax, contractType)}.`,
        tax_note: withTax
            ? note(input.taxSum, input.taxSumString)
            : TAX_NOTE_NO_TAX,
        tax_note_month: withTax
            ? note(taxSumMonth, taxSumMonthString)
            : TAX_NOTE_NO_TAX,
        tax_sum_month: taxSumMonth,
        tax_sum_month_string: taxSumMonthString,
    };
};
