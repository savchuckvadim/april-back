import { Injectable } from '@nestjs/common';
import { ProductRowDto } from '../dto/product-row/product-row.dto';
import { ProductTypeEnum } from '../dto/product/product.dto';
import { ClientTypeEnum } from '../type/client.type';
import { formatRuble, formatMoney, getCaseMonthes } from '../lib/rubles.util';
import { taxIncludedIn } from '../lib/tax.util';

export interface Product {
    productNumber: number;
    productName: string;
    productQuantity: number;
    productMeasure: string;
    productPrice: string;
    productSum: string;
    productSumString: string;
    productMonthSum: string;
    productMonthSumString: string;
    productDiscountSum: string;
    productDiscountSumString: string;
    productDiscountSumMonth: string;
    productDiscountSumStringMonth: string;
    complect_sup?: string;
    complectName?: string;
    productPriceDefault?: string;
    productSumDefault?: string;
    discountPercent?: number;
    discountAmount?: number;
    taxSum?: string;
    taxSumString?: string;
    quantityString: string;
    productContractName: string;
    supplyNameMarketing: string;
    supplyNameString: string;
    supplyUsersCount: string;
    productWithContractName: string;
    monthQuantityString: string;
    contractFullName: string;
}

@Injectable()
export class DocumentProductRowService {
    public getProducts(
        arows: ProductRowDto[],
        contractName: string,
        isProduct: boolean,
        contractCoefficient: number,
        /** Договор: тип клиента (бюджетник — одна единица). КП и счёт: null — количество как есть. */
        clientType: ClientTypeEnum | null,
        /**
         * Начисляется ли НДС (`getWithTax`: поставщик на НДС и вид договора не
         * лицензия). Нет — налог строки пустой, как и в итогах. По умолчанию
         * true: прежние вызовы без признака печатали налог по ставке.
         */
        withTax: boolean = true,
    ): Product[] {
        const contractFullName = isProduct
            ? `${contractName} длительность ${contractCoefficient} мес.`
            : contractName;
        const products: Product[] = [];

        for (let i = 0; i < arows.length; i++) {
            const row = arows[i];
            // договор бюджетника (Laravel getProducts): одна единица без аванса
            const productQuantity =
                clientType === ClientTypeEnum.ORG_STATE
                    ? 1
                    : row.price.quantity;
            const monthQuantity = productQuantity * contractCoefficient;
            const monthQuantityString = getCaseMonthes(monthQuantity);
            // сумма строки — за всё количество: в месяц делим на него, не на 1
            const paidMonths = row.price.quantity * contractCoefficient;

            const productSumDefaultNum = Number(
                (row.price.default * row.price.quantity).toFixed(2),
            );
            const productSumDefault = formatMoney(productSumDefaultNum);

            const productSumNum = Number(row.price.sum.toFixed(2));
            const productSum = formatMoney(productSumNum);
            const productSumString = formatRuble(productSumNum);
            // со скидкой: сумма / количество / месяцев договора
            const productMonthSumNum =
                paidMonths > 0
                    ? Number((row.price.sum / paidMonths).toFixed(2))
                    : 0;
            const productMonthSum = formatMoney(productMonthSumNum);
            const productMonthSumString = formatRuble(productMonthSumNum);

            const productPriceDefault = formatMoney(
                Number(row.price.default.toFixed(2)),
            );
            const productPrice = formatMoney(
                Number(row.price.current.toFixed(2)),
            );

            const discountPercent = Number(
                (100 - 100 * row.price.discount.precent).toFixed(2),
            );
            // скидка — разница цены до и после скидки за всё количество
            // (было: сравнение процента с долей, скидка всегда 0)
            const discountPerUnit = Math.max(
                0,
                row.price.default - row.price.current,
            );
            const discountSumNum = Number(
                (discountPerUnit * row.price.quantity).toFixed(2),
            );
            const discountSumMonthNum =
                paidMonths > 0
                    ? Number((discountSumNum / paidMonths).toFixed(2))
                    : 0;
            const discountSum = formatMoney(discountSumNum);
            const discountSumString = formatRuble(discountSumNum);
            const discountSumMonth = formatMoney(discountSumMonthNum);
            const discountSumStringMonth = formatRuble(discountSumMonthNum);

            const taxSumNum = withTax ? taxIncludedIn(row.price.sum) : 0;
            const taxSum = withTax ? formatMoney(taxSumNum) : '';
            const taxSumString = withTax ? formatRuble(taxSumNum) : '';

            // Академия — обучение, а не сопровождение ЭПС: формулировку
            // договора («Услуги по сопровождению…») к ней не подставляем
            const productContractName = this.isAcademyRow(row)
                ? ''
                : row.product.contract.contract?.productName || '';
            const supplyNameMarketing = row.supply?.forkp || '';
            const supplyNameString = row.supply?.name || '';
            const digits = supplyNameString.replace(/\D/g, ''); // "3" или "10"
            const num = digits ? parseInt(digits, 10) : 1;
            const supplyUsersCount = num.toString();
            const productWithContractName = [
                productContractName,
                row.product.name,
                supplyNameMarketing,
            ]
                .filter(Boolean)
                .join(' ');
            const quantityString = row.product.quantityForKp || '';

            products.push({
                productNumber: i + 1,
                productName: row.name,
                productQuantity: productQuantity,
                productMeasure: row.price.measure.name,
                productPrice,
                productSum,
                productSumString,
                productMonthSum,
                productMonthSumString,
                productDiscountSum: discountSum,
                productDiscountSumMonth: discountSumMonth,
                productDiscountSumString: discountSumString,
                productDiscountSumStringMonth: discountSumStringMonth,
                productPriceDefault,
                productSumDefault,
                discountPercent,
                taxSum,
                taxSumString,
                quantityString, // интернет версия на один одновременный доступ к системе
                productContractName,
                supplyNameMarketing,
                supplyNameString,
                supplyUsersCount,
                productWithContractName,
                monthQuantityString,
                contractFullName,
            });
        }

        return products;
    }

    private isAcademyRow(row: ProductRowDto): boolean {
        return (
            row.productType === ProductTypeEnum.academy ||
            row.product?.type === ProductTypeEnum.academy
        );
    }

    // private getSupplyProducts(
    //     arows: any[],
    //     contractName: string,
    //     isProduct: boolean,
    //     contractCoefficient: number,
    //     clientType: ClientTypeEnum,
    // ): Product[] {
    //     const contractFullName = isProduct
    //         ? `${contractName} длительность ${contractCoefficient} мес.`
    //         : contractName;
    //     const products: Product[] = [];

    //     for (let i = 0; i < arows.length; i++) {
    //         const row = arows[i];
    //         const productQuantity = row.price.quantity;
    //         const productContractCoefficient = row.product.contractCoefficient;
    //         const quantity = productQuantity * productContractCoefficient;
    //         const complect_sup =
    //             row.productType === 'garant' ? row.currentSupply.name : '';

    //         const productPrice = Number(row.price.current).toFixed(2);
    //         const productSum = Number(row.price.sum).toFixed(2);
    //         const productPriceDefault = Number(row.price.default).toFixed(2);

    //         products.push({
    //             productNumber: i + 1,
    //             productName: `${contractFullName}(${row.name})`,
    //             productQuantity: productQuantity,
    //             productMeasure: row.price.measure.name,
    //             productPrice: productPrice,
    //             productSum: productSum,
    //             complect_sup: complect_sup,
    //             complectName: row.name,
    //             productPriceDefault: productPriceDefault,
    //         });
    //     }

    //     return products;
    // }
}
