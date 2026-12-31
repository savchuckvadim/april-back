import { formatRuble } from '../../document-generate/lib/rubles.util';
import { roundMoney } from '../../document-generate/lib/money.util';
import type { ProductTerm } from '../../document-generate/lib/product-term.util';
import type {
    SupplyReportContentData,
    SupplyReportProductRow,
    SupplyReportSetData,
} from './supply-report-set.util';
import { getMonthTitleAccusative, toMoneyString } from './supply-report.util';

/** Поля данных отчёта, которые собираются из наборов. */
export interface SupplyReportMergedSets {
    contract_type: string;
    total_sum: number;
    prepayment_sum: number;
    /** Срок в месяцах; у наборов он разный — «набор: срок» через точку с запятой. */
    prepayment_quantity: number | string;
    complect_fields_left: string;
    complect_fields_right: string;
    complect_lt_left: string;
    complect_lt_right: string;
    complect_pk: string;
    productRows: SupplyReportProductRow[];
    totalData: Record<string, string | number>;
}

/** Значение набора или комплекта и чьё оно. */
interface Titled {
    title: string;
    value: string;
}

const uniqueJoined = (values: readonly string[]): string =>
    [...new Set(values.filter(Boolean))].join('; ');

/** Значение у всех одно: печатается оно само, иначе «набор: значение». */
const commonOrTitled = (items: readonly Titled[]): string =>
    new Set(items.map(({ value }) => value)).size <= 1
        ? (items[0]?.value ?? '')
        : items
              .filter(({ value }) => value)
              .map(({ title, value }) => `${title}: ${value}`)
              .join('; ');

/** Срок числом, пока он общий: шаблоны ждут число. */
const commonMonths = (
    items: readonly { title: string; months: number }[],
): number | string =>
    new Set(items.map(({ months }) => months)).size === 1
        ? items[0].months
        : commonOrTitled(
              items.map(({ title, months }) => ({
                  title,
                  value: String(months),
              })),
          );

/** Тексты друг под другом, над каждым чьё это наполнение. */
const stacked = (items: readonly Titled[]): string =>
    items.length === 1
        ? items[0].value
        : items
              .filter(({ value }) => value.trim())
              .map(({ title, value }) => `${title}:\n${value.trimEnd()}`)
              .join('\n\n');

const sumOf = (values: readonly number[]): number =>
    roundMoney(values.reduce((acc, value) => acc + value, 0));

const rublesInWords = (money: string): string =>
    `(${formatRuble(Number(money))})`;

const termText = ({ count, months }: ProductTerm): string =>
    count > 1
        ? `${count} шт. на ${getMonthTitleAccusative(months)}`
        : getMonthTitleAccusative(months);

/** Договор, срок и цена месяца набора: подпись под его названием. */
export const supplyReportSetNote = ({
    contractName,
    money,
    total,
}: SupplyReportSetData): string => {
    const { term, month } = total ?? money;
    return [
        contractName,
        termText(term),
        `${toMoneyString(month)} руб. в месяц`,
    ]
        .filter(Boolean)
        .join(', ');
};

/** Стоимость набора. */
export const supplyReportSetSum = ({
    money,
    total,
}: SupplyReportSetData): string => toMoneyString((total ?? money).sum);

/**
 * Строка-заголовок варианта в таблице товаров. Своей ячейки для названия
 * варианта в шаблонах нет, а менять шаблоны порталов ради неё не нужно:
 * подпись встаёт на место вида размещения, под названием.
 */
const captionRow = (set: SupplyReportSetData): SupplyReportProductRow => ({
    productNumber: '',
    productName: set.title,
    productQuantity: '',
    productMeasure: '',
    productPrice: '',
    productSum: '',
    complect_sup: `${supplyReportSetNote(set)}, всего ${supplyReportSetSum(set)} руб.`,
    complectName: set.title,
    productPriceDefault: '',
    productTotalQuantity: '',
});

/** Строки всех наборов подряд, каждый под своим названием. */
const mergeRows = (
    sets: readonly SupplyReportSetData[],
): SupplyReportProductRow[] =>
    sets.length === 1
        ? sets[0].rows
        : sets.flatMap(set => [captionRow(set), ...set.rows]);

/** Итоги под таблицей товаров, в том числе суммы прописью. */
const mergeTotals = (
    sets: readonly SupplyReportSetData[],
): Record<string, string | number> => {
    const totals = sets.flatMap(({ title, total }) =>
        total ? [{ ...total, title }] : [],
    );
    if (!totals.length) return {};

    const sum = toMoneyString(sumOf(totals.map(total => total.sum)));
    const month = toMoneyString(sumOf(totals.map(total => total.month)));
    const terms = totals.map(({ title, term }) => ({
        title,
        months: term.months,
    }));
    const months = commonMonths(terms);
    const monthsText = commonOrTitled(
        terms.map(item => ({
            title: item.title,
            value: getMonthTitleAccusative(item.months),
        })),
    );

    return {
        total_product_name: commonOrTitled(
            totals.map(({ title, name }) => ({ title, value: name })),
        ),
        total_supply_name: uniqueJoined(totals.map(total => total.supplyName)),
        total_prepayment_quantity: months,
        total_prepayment_quantity_string: monthsText,
        total_prepayment_sum: sum,
        total_prepayment_sum_string: rublesInWords(sum),
        contract_total_sum: sum,
        contract_total_sum_string: rublesInWords(sum),
        total_quantity: months,
        total_quantity_string: monthsText,
        total_month_sum: month,
        total_month_sum_string: rublesInWords(month),
        total_measure: uniqueJoined(totals.map(total => total.measure)),
    };
};

/**
 * Наборы отчёта в полях Word-шаблона. Набор с одним наполнением даёт те же
 * значения, что и раньше. Наборов или комплектов несколько: товары стоят под
 * названием своего варианта, наполнение под названием комплекта, суммы
 * складываются. Шаблоны порталов при этом остаются прежними.
 */
export const mergeSupplyReportSets = (
    sets: readonly SupplyReportSetData[],
): SupplyReportMergedSets => {
    const contents = sets.flatMap(set => set.contents);
    const textsOf = (key: keyof SupplyReportContentData): Titled[] =>
        contents.map(content => ({
            title: content.title,
            value: content[key],
        }));
    return {
        contract_type: commonOrTitled(
            sets.map(({ title, contractName }) => ({
                title,
                value: contractName,
            })),
        ),
        total_sum: sumOf(sets.map(({ money }) => money.sum)),
        prepayment_sum: sumOf(sets.map(({ money }) => money.month)),
        prepayment_quantity: commonMonths(
            sets.map(({ title, money }) => ({
                title,
                months: money.term.months,
            })),
        ),
        complect_fields_left: stacked(textsOf('iblocks')),
        complect_fields_right: stacked(textsOf('ifree')),
        complect_lt_left: stacked(textsOf('ltFree')),
        complect_lt_right: stacked(textsOf('ltPaid')),
        complect_pk: commonOrTitled(textsOf('pk')),
        productRows: mergeRows(sets),
        totalData: mergeTotals(sets),
    };
};
