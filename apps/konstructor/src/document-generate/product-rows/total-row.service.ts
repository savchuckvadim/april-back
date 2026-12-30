import { ProductRowDto } from '../dto/product-row/product-row.dto';
import { Injectable } from '@nestjs/common';
import { ClientTypeEnum } from '../type/client.type';
import { CONTRACT_LTYPE } from '../type/contract.type';
import { numberToWords } from '@lib/garant/supply/lib/supply-template.util';
import { formatRuble, formatMoney, getCaseMonthes } from '../lib/rubles.util';
import { taxIncludedIn } from '../lib/tax.util';
import {
    ContractTaxTexts,
    getContractTaxTexts,
} from '../lib/contract-tax-text.util';
import {
    normalizeContractMonths,
    usesContractMonths,
} from '../lib/contract-months.util';
import {
    isLicenceRow,
    productTermOf,
    termMonthSum,
} from '../lib/product-term.util';

interface IContractTotalRowData {
    total_product_name: string;
    total_month_sum: string;
    total_month_sum_string: string;
    total_measure: string;
}
export interface ITotalRowData extends IContractTotalRowData {
    total_prepayment_quantity: number;
    total_prepayment_quantity_string: string;
    total_prepayment_sum: string;
    total_prepayment_sum_string: string;
    total_product_quantity: number;
    total_product_quantity_string: string;
    total_month_quantity: number;
    total_month_quantity_string: string;
    contract_total_sum: string;
    contract_total_sum_string: string;
    with_tax: boolean;
    tax_sum: string;
    tax_sum_string: string;
    total_full_string: string;
    total_discount_sum: string;
    total_discount_sum_string: string;
    total_discount_sum_month: string;
    total_discount_sum_month_string: string;
    contract_total_sum_without_tax: string;
    contract_total_sum_without_tax_string: string;
}
/** Срок, за который посчитана общая сумма договора (отдельные метки для п. 4.5). */
export interface IContractMonthsData {
    /**
     * Число месяцев: contractMonths у бюджетника на услугах, иначе срок по
     * товару (`productTermOf`): две лицензии на год — год, два абонемента на
     * полгода — тоже год
     */
    contract_months: number;
    /** Тот же срок прописью: «двенадцать месяцев» */
    contract_months_string: string;
}
/**
 * Итоги ДОГОВОРА: общие итоги плюс метки срока и НДС (фразы шаблона зависят
 * от поставщика). Количество и строки количества (`total_month_quantity*`,
 * `total_prepayment_quantity*`, `total_product_quantity*`) считаются по товару
 * и от `contractMonths` не зависят: их печатает спецификация.
 */
export interface IContractTotalData
    extends ITotalRowData,
        ContractTaxTexts,
        IContractMonthsData {}
/** Параметры сборки итогов договора, которых нет в строке «Итого». */
export interface IContractTotalParams {
    /** Вид договора: от него зависят формула суммы и подпись про НДС */
    contractType?: CONTRACT_LTYPE;
    /**
     * Число месяцев действия договора с фронта. Учитывается только у
     * бюджетников на договоре услуг (`usesContractMonths`).
     */
    contractMonths?: number | null;
}
/** Итоги КП: плюс честная цена за месяц (сумма / количество / месяцев договора). */
export interface IOfferTotalRowData extends ITotalRowData {
    total_per_month_sum: string;
    total_per_month_sum_string: string;
}
interface IZofferTotalRowData {
    totalProductName: string;
    supplyShortName: string;
    supplyFullName: string;
    totalSumMonth: number;
    totalSum: number;
    totalQuantity: number;
    totalMeasure: string;
}
@Injectable()
export class DocumentTotalRowService {
    /**
     * Итог для «3 КП»: сумма за весь срок, срок в месяцах и цена месяца.
     * Сумма строки уже посчитана за весь срок лицензии или абонемента, на
     * месяцы договора она не делится: деление занижало её в 6, 12 или 24 раза.
     * Письмо называет их вместе, поэтому месяц × срок равен сумме: четыре
     * лицензии на два года идут как 24 месяца, и месяц считается за все четыре.
     */
    getZofferData(total: ProductRowDto): IZofferTotalRowData {
        const totalProductName = total.name;
        const supplyShortName = total.currentSupply.name;
        const supplyFullName = total.currentSupply.quantityForKp ?? '';
        const term = productTermOf(
            total.price.quantity,
            total.product.contractCoefficient,
            isLicenceRow(total),
        );
        const totalSumMonth = termMonthSum(total.price.sum, term);
        const totalSum = Number(total.price.sum.toFixed(2));
        const totalQuantity = Number(term.months.toFixed(2));
        const totalMeasure = 'мес.'; // totalPrice.measure.name

        return {
            totalProductName,
            supplyShortName,
            supplyFullName,
            totalSumMonth,
            totalSum,
            totalQuantity,
            totalMeasure,
        };
    }

    /**
     * Итоги ДОГОВОРА. `total_month_sum` — цена ЕДИНИЦЫ товара
     * (`price.current`): в договоре называем единицу и её цену («лицензия на
     * 6 мес. — X ₽»), раскладывать лицензию помесячно юридически нельзя. У
     * услуг на месяц единица и есть месяц.
     *
     * Общая сумма договора (`contract_total_sum`):
     * - бюджетник на договоре услуг: сумма за месяц × `contractMonths`
     *   (количество товара в строках не учитывается); без `contractMonths`
     *   прежнее поведение — цена × количество;
     * - лицензия и абонемент: цена единицы за срок лицензии (абонемента) ×
     *   количество, даты «с–по» и `contractMonths` не влияют;
     * - остальные клиенты: цена × количество (аванс).
     *
     * Бюджетник платит без аванса: «предоплата» — одна единица, помесячная
     * сумма спецификации остаётся помесячной.
     */
    public getContractData(
        total: ProductRowDto,
        clientType: ClientTypeEnum,
        withTax: boolean,
        params: IContractTotalParams = {},
    ): IContractTotalData {
        const months = usesContractMonths(clientType, params.contractType)
            ? normalizeContractMonths(params.contractMonths)
            : null;
        const totals = this.buildTotals(total, withTax, months);
        const productTerm = productTermOf(
            total.price.quantity,
            total.product.contractCoefficient,
            isLicenceRow(total),
        );
        const termMonths = months ?? productTerm.months;
        const result: IContractTotalData = {
            ...totals,
            contract_months: termMonths,
            contract_months_string: this.getMonthsInWords(termMonths),
            ...getContractTaxTexts({
                withTax,
                contractType: params.contractType,
                monthSum: Number(total.price.current.toFixed(2)),
                taxSum: totals.tax_sum,
                taxSumString: totals.tax_sum_string,
            }),
        };
        if (clientType !== ClientTypeEnum.ORG_STATE) return result;
        return {
            ...result,
            total_prepayment_quantity: 1,
            total_prepayment_quantity_string: '1 месяц',
            total_prepayment_sum: result.total_month_sum,
            total_prepayment_sum_string: result.total_month_sum_string,
        };
    }

    /**
     * Итоги КП. Договорной логики бюджетников здесь нет: предоплата — вся
     * сумма, как у всех. Плюс цена за месяц для наглядности —
     * `сумма / количество / месяцев в договоре` (услуги 4 мес.: сумма / 4;
     * лицензия на 6 мес.: сумма / 6). `total_month_sum` остаётся ценой
     * единицы: так его читает строка «Итого» уже загруженных шаблонов
     * (цена × количество = сумма), менять её смысл — сломать их.
     */
    public getOfferData(
        total: ProductRowDto,
        withTax: boolean,
    ): IOfferTotalRowData {
        const result = this.buildTotals(total, withTax);
        const perMonthNum = this.perMonthSum(total);
        return {
            ...result,
            total_per_month_sum: formatMoney(perMonthNum),
            total_per_month_sum_string: `(${formatRuble(perMonthNum)})`,
        };
    }

    /** Цена единицы за месяц: сумма / количество / месяцев в единице; нет срока — ноль. */
    private perMonthSum(total: ProductRowDto): number {
        const months = total.price.quantity * total.product.contractCoefficient;
        return months > 0 ? Number((total.price.sum / months).toFixed(2)) : 0;
    }

    /**
     * Общие итоги набора: предоплата — вся сумма за весь срок.
     * `contractMonths` задан — от него считается только сумма договора
     * (цена за месяц × месяцы), налог и скидка пересчитываются от этой суммы.
     * Количество и строки количества остаются по товару: их печатает
     * спецификация.
     */
    private buildTotals(
        total: ProductRowDto,
        withTax: boolean,
        contractMonths: number | null = null,
    ): ITotalRowData {
        const totalSumMonthNum = Number(total.price.current.toFixed(2));
        const contractSumNum =
            contractMonths !== null
                ? Number((totalSumMonthNum * contractMonths).toFixed(2))
                : Number(total.price.sum.toFixed(2));

        const contractSum = formatMoney(contractSumNum);
        const totalSumMonth = formatMoney(totalSumMonthNum);

        const productQuantity = total.price.quantity;
        const productQuantityString =
            this.getMonthWithTitleAccusative(productQuantity);
        const productContractCoefficient = total.product.contractCoefficient;
        const totalMonthQuantity = productQuantity * productContractCoefficient;

        const totalMonthQuantityString =
            this.getMonthWithTitleAccusative(totalMonthQuantity);

        const contractSumString = `(${formatRuble(contractSumNum)})`;
        const totalSumMonthString = `(${formatRuble(totalSumMonthNum)})`;

        const taxSumNum = withTax
            ? taxIncludedIn(
                  contractMonths !== null
                      ? contractSumNum
                      : Number(total.price.sum),
              )
            : 0;
        const taxSum = withTax ? formatMoney(taxSumNum) : '';
        const taxSumString = withTax ? `(${formatRuble(taxSumNum)})` : '';
        const contractSumWithoutTaxNum = withTax
            ? Number((contractSumNum - taxSumNum).toFixed(2))
            : contractSumNum;
        const contractSumWithoutTax = formatMoney(contractSumWithoutTaxNum);

        const contractSumWithoutTaxString = withTax
            ? `(${formatRuble(contractSumWithoutTaxNum)})`
            : '';

        // precent — коэффициент цены после скидки к базе (0.8 → скидка = contractSum * (1/precent - 1)).
        const precent = total.price.discount.precent;
        const totalDiscountSumNum =
            precent > 0 && precent < 1
                ? Number((contractSumNum * (1 / precent - 1)).toFixed(2))
                : 0;
        const totalDiscountSum = formatMoney(totalDiscountSumNum);
        const totalDiscountSumString = `(${formatRuble(totalDiscountSumNum)})`;

        const totalDiscountSumMonthNum =
            precent > 0 && precent < 1
                ? Number((totalSumMonthNum * (1 / precent - 1)).toFixed(2))
                : 0;
        const totalDiscountSumMonth = formatMoney(totalDiscountSumMonthNum);
        const totalDiscountSumMonthString = `(${formatRuble(totalDiscountSumMonthNum)})`;
        const totalFullString = this.getTotalFullString(
            contractSumNum,
            taxSumNum,
            withTax,
        );

        return {
            total_product_name: total.name,
            total_month_sum: totalSumMonth,
            total_month_sum_string: totalSumMonthString,
            total_measure: total.price.measure.name,
            total_prepayment_quantity: totalMonthQuantity,
            total_prepayment_quantity_string: totalMonthQuantityString,
            total_prepayment_sum: contractSum,
            total_prepayment_sum_string: contractSumString,
            contract_total_sum: contractSum,
            contract_total_sum_string: contractSumString,
            total_month_quantity: totalMonthQuantity,
            total_month_quantity_string: totalMonthQuantityString,
            total_product_quantity: productQuantity,
            total_product_quantity_string: productQuantityString,
            with_tax: withTax,
            tax_sum: taxSum,
            tax_sum_string: taxSumString,
            contract_total_sum_without_tax: contractSumWithoutTax,
            contract_total_sum_without_tax_string: contractSumWithoutTaxString,
            total_full_string: totalFullString,
            total_discount_sum: totalDiscountSum,
            total_discount_sum_string: totalDiscountSumString,
            total_discount_sum_month: totalDiscountSumMonth,
            total_discount_sum_month_string: totalDiscountSumMonthString,
        };
    }

    private getTotalFullString(
        contractSumNum: number,
        taxSumNum: number,
        withTax: boolean,
    ): string {
        const contractSum = formatMoney(contractSumNum);
        const taxSum = formatMoney(taxSumNum);
        if (withTax) {
            return `${contractSum} руб. (${formatRuble(contractSumNum)}), в том числе НДС 5% ${taxSum} (${formatRuble(taxSumNum)}), на основании подпункта 1 пункта 8 статьи 164 НК РФ.`;
        } else {
            return `${contractSum} руб. (${formatRuble(contractSumNum)})`;
        }
    }

    private getSupplyReportData(total: ProductRowDto) {
        const productQuantity = total.price.quantity;
        const productContractCoefficient = total.product.contractCoefficient;
        const totalQuantity = productQuantity * productContractCoefficient;

        const contractSum = Number(total.price.sum).toFixed(2);
        const totalSumCurrent = total.price.current;
        const totalSumMonth = Number(
            (totalSumCurrent / productContractCoefficient).toFixed(2),
        );

        const totalQuantityString =
            this.getMonthWithTitleAccusative(totalQuantity);

        const contractSumString = `(${formatRuble(Number(contractSum))})`;
        const totalSumMonthString = `(${formatRuble(Number(totalSumMonth))})`;

        return {
            total_product_name: total.name,
            total_supply_name: total.supply?.name || '',
            total_prepayment_quantity: totalQuantity,
            total_prepayment_quantity_string: totalQuantityString,
            total_prepayment_sum: contractSum,
            total_prepayment_sum_string: contractSumString,
            contract_total_sum: contractSum,
            contract_total_sum_string: contractSumString,
            total_quantity: totalQuantity,
            total_quantity_string: totalQuantityString,
            total_month_sum: totalSumMonth,
            total_month_sum_string: totalSumMonthString,
            total_measure: total.price.measure.name,
        };
    }

    /** «двенадцать месяцев», «один месяц», «три месяца» */
    private getMonthsInWords(months: number): string {
        return `${numberToWords(months)} ${getCaseMonthes(months)}`;
    }

    private getMonthWithTitleAccusative(quantity: number): string {
        const casedMonthTitle = getCaseMonthes(quantity);
        return `${quantity} ${casedMonthTitle}`;
    }
}
