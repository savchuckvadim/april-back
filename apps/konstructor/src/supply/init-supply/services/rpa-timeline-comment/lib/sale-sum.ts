import {
    productTermOf,
    termMonthSum,
    type ProductTerm,
} from '@app/konstructor/document-generate/lib/product-term.util';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { formatRubles } from '@app/konstructor/modules/sales-document-flow/lib/sales-document-summary';
import type { InitSupplyDto } from '../../../dto/init-supply.dto';

/** Сумма в записи ленты: «190 185,60 руб.». */
export const sumText = (value: number): string => `${formatRubles(value)} руб.`;

/** Деньги набора: сумма, срок, за который она заплачена, и цена месяца. */
export interface SaleSum {
    total: number;
    month: number;
    term: ProductTerm;
}

/** Деньги набора по его итоговой строке; без цены в строке: null. */
export const saleSumOf = (dto: InitSupplyDto): SaleSum | null => {
    const price = dto.total?.[0]?.price;
    if (!price) return null;
    const total = Number(price.sum.toFixed(2));
    const term = productTermOf(
        price.quantity,
        dto.contract.prepayment,
        dto.contractType === CONTRACT_LTYPE.LIC,
    );
    return { total, month: termMonthSum(total, term), term };
};
