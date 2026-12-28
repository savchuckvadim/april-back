import type { ProductRowDto } from '../dto/product-row/product-row.dto';
import { CONTRACT_CODE } from '../type/contract.type';
import { roundMoney } from './money.util';

/** Сколько куплено и на какой срок: 4 лицензии на 24 месяца, услуги на 5 месяцев. */
export interface ProductTerm {
    /** Штук, действующих одновременно */
    count: number;
    /** Месяцев, за которые заплачена вся сумма */
    months: number;
}

const LICENCE_CODES: ReadonlySet<string> = new Set([
    CONTRACT_CODE.LIC,
    CONTRACT_CODE.LIC6,
    CONTRACT_CODE.LIC12,
    CONTRACT_CODE.LIC24,
]);

/** Товар строки продан лицензией: вид договора лежит в самом продукте. */
export const isLicenceRow = (row: Pick<ProductRowDto, 'product'>): boolean =>
    LICENCE_CODES.has(row.product?.contract?.code);

/**
 * Срок покупки. Несколько лицензий на срок действуют одновременно: срок
 * остаётся один, растёт число штук. Услуги, абонемент и ключ идут подряд:
 * два абонемента на полгода — это год. Лицензия без своего срока (множитель 1)
 * одна, а количество товара и есть её месяцы, как в легаси.
 */
export const productTermOf = (
    quantity: number,
    unitMonths: number,
    isLicence: boolean,
): ProductTerm =>
    isLicence && unitMonths > 1
        ? { count: quantity, months: unitMonths }
        : { count: 1, months: quantity * unitMonths };

/** Цена месяца за всё количество: месяц × срок даёт сумму. Срока нет — ноль. */
export const termMonthSum = (sum: number, { months }: ProductTerm): number =>
    months > 0 ? roundMoney(sum / months) : 0;
