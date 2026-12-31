import { ComplectDto } from '@app/konstructor/document-generate/dto/complect/complect.dto';
import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { ProductTypeEnum } from '@app/konstructor/document-generate/dto/product/product.dto';
import type { ContractSpecificationItemDto } from '@app/konstructor/document-generate/dto/specification/specification.dto';
import { SupplyTypeEnum } from '@app/konstructor/document-generate/type/bx-rq.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { consaltingFromComplect } from './contract-consalting.util';
import {
    buildSpecificationItems,
    type RowMoney,
    type SpecificationLt,
    type SupplyContractTexts,
} from './contract-form.util';
import { getContractIBlocks } from './contract-iblocks.util';

/** Тип поставки из запроса; незнакомое значение читается как интернет-версия. */
export const toSupplyType = (value: unknown): SupplyTypeEnum =>
    value === SupplyTypeEnum.PROXIMA
        ? SupplyTypeEnum.PROXIMA
        : SupplyTypeEnum.INTERNET;

/** Денежная часть строк: месяц, сумма и количество. */
export const rowsMoney = (rows: readonly ProductRowDto[]): RowMoney[] =>
    rows
        .filter(row => row.price)
        .map(row => ({
            month: row.price.month,
            sum: row.price.sum,
            quantity: row.price.quantity,
        }));

/** Названия товаров-комплектов: строки Гаранта. */
export const productNamesOf = (rows: readonly ProductRowDto[]): string[] =>
    rows
        .filter(
            row =>
                (row.productType ?? row.product?.type) ===
                ProductTypeEnum.garant,
        )
        .map(row => row.product?.name || row.name)
        .filter(Boolean);

/** Тексты поставки не нужны: их печатает только договор. */
const NO_SUPPLY_TEXTS: SupplyContractTexts = {
    name: '',
    comment: '',
    email: '',
    loginsQuantity: '',
    distributive: '',
    deliveryWay: '',
    quantityForKp: '',
};

/** Legal Tech набора неизвестен или его нет. */
export const NO_LT: SpecificationLt = {
    freePacket: '',
    freeServices: [],
    paidPacket: '',
    paidServices: [],
};

/** Набор или один его комплект: всё, из чего собирается спецификация. */
export interface SetSpecificationSource {
    contractType: CONTRACT_LTYPE;
    supplyType: SupplyTypeEnum;
    /** Тексты поставки для договора; без них строки про размещение пустые. */
    supply?: SupplyContractTexts;
    /** Месяцев в единице товара (`contract.prepayment`): 1 / 6 / 12 / 24. */
    contractCoefficient: number;
    rows: ProductRowDto[];
    complect: ComplectDto[];
    lt: SpecificationLt;
    /** «Наименование»; без него названия строк Гаранта. */
    productNames?: string[];
}

/**
 * Спецификация набора из его собственных данных: наполнение, консалтинг,
 * Legal Tech, срок и количество. Ею пользуются форма договора, заявка на
 * поставку и отчёт о поставке, поэтому один и тот же набор описан в них
 * одинаково.
 */
export const buildSetSpecification = (
    source: SetSpecificationSource,
): ContractSpecificationItemDto[] =>
    buildSpecificationItems({
        contractType: source.contractType,
        supplyType: source.supplyType,
        supply: source.supply ?? NO_SUPPLY_TEXTS,
        contractCoefficient: source.contractCoefficient,
        productNames: source.productNames ?? productNamesOf(source.rows),
        rows: rowsMoney(source.rows),
        consalting: consaltingFromComplect(source.complect, source.rows),
        lt: source.lt,
        iblocks: getContractIBlocks(source.complect),
    });
