import {
    buildSetSpecification,
    NO_LT,
    toSupplyType,
} from '../../contract/specification-form/lib/set-specification.util';
import { collectSetRows } from '../../offer-word/lib/collect-set-rows.util';
import { INFOBLOCK_GROUP_TYPE } from '../dto/complect/complect.type';
import type { ContractGarantSectionDto } from '../dto/complect/contract-garant-section.dto';
import type { DocumentVariantDto } from '../dto/document-variant/document-variant.dto';
import type { ProductRowDto } from '../dto/product-row/product-row.dto';
import type { ContractSpecificationDto } from '../dto/specification/specification.dto';
import { ALTERNATIVE_ROW_TYPE } from '../product-rows/product-set-marks.util';

/** По комплектам наполнение раскладывается, когда их в наборе два и больше. */
const MIN_COMPLECTS_TO_SPLIT = 2;

/** Товары набора построчно. */
export interface SaleGoods {
    rows: ProductRowDto[];
    /** Набор продаётся одной строкой: цены товаров внутри него клиенту не называли. */
    isCollapsed: boolean;
}

/**
 * Товары общего набора варианта, каждый своей строкой, в порядке `rows` (он же
 * на экране «Цены» и в договоре). Свёрнутый набор может лежать в `rows` одной
 * итоговой строкой: тогда товары берутся из `sets.general`, где они стоят по
 * видам. Наборы для сравнения сюда не входят.
 */
export const saleGoodsOf = ({
    rows,
    sets,
}: Partial<Pick<DocumentVariantDto, 'rows' | 'sets'>>): SaleGoods => {
    const general = sets?.general ?? [];
    const fromSets = general.flatMap(set => collectSetRows(set?.rows));
    const isCollapsed =
        fromSets.length > 0 && general.some(set => Boolean(set?.show));
    const listed = (rows ?? []).filter(
        row => row.type !== ALTERNATIVE_ROW_TYPE,
    );
    const isTotalOnly = isCollapsed && listed.length === 1;
    return {
        rows:
            isTotalOnly || listed.length < fromSets.length ? fromSets : listed,
        isCollapsed,
    };
};

/** Комплекты варианта со своим наполнением; один комплект раскладывать незачем. */
export const splitComplectsOf = ({
    complects,
}: Partial<
    Pick<DocumentVariantDto, 'complects'>
>): ContractGarantSectionDto[] =>
    (complects?.length ?? 0) >= MIN_COMPLECTS_TO_SPLIT ? (complects ?? []) : [];

/**
 * Legal Tech описан на весь набор, комплекты его между собой не делят: так
 * шлёт фронт, который поля `lt` у комплекта ещё не знает.
 */
export const hasCommonLt = (
    variant: Pick<DocumentVariantDto, 'complects' | 'lt'>,
): boolean =>
    Boolean(variant.lt) && splitComplectsOf(variant).some(({ lt }) => !lt);

/** Что у набора общее для всех его комплектов: договор, поставка и строки. */
export type SaleSetScope = Pick<
    DocumentVariantDto,
    'contractType' | 'contract' | 'supply' | 'rows'
>;

/** Строка таблицы цен, от которой построен раздел; без `rowIndex` её нет. */
export const rowOfSection = (
    { rowIndex }: Pick<ContractGarantSectionDto, 'rowIndex'>,
    rows: readonly ProductRowDto[] | undefined,
): ProductRowDto | undefined =>
    rowIndex === undefined ? undefined : rows?.[rowIndex];

const unitMonthsOf = ({ contract }: SaleSetScope): number =>
    Number(contract?.prepayment) || 1;

/**
 * Спецификация варианта из его собственных данных. Открытая сборка сюда не
 * подмешивается: у соседнего варианта свои консалтинг, срок и Legal Tech.
 * Без `productNames` наименование составляют комплекты набора.
 */
export const variantSpecificationOf = (
    variant: DocumentVariantDto,
    productNames?: string[],
): ContractSpecificationDto => ({
    items: buildSetSpecification({
        contractType: variant.contractType,
        supplyType: toSupplyType(variant.supply?.type),
        contractCoefficient: unitMonthsOf(variant),
        rows: saleGoodsOf(variant).rows,
        complect: variant.complect ?? [],
        lt: variant.lt ?? NO_LT,
        productNames,
    }),
});

/** Спецификация одного комплекта набора: его наполнение и его Legal Tech. */
export const complectSpecificationOf = (
    section: ContractGarantSectionDto,
    scope: SaleSetScope,
): ContractSpecificationDto => {
    const row = rowOfSection(section, scope.rows);
    return {
        items: buildSetSpecification({
            contractType: scope.contractType,
            supplyType: toSupplyType(
                row?.currentSupply?.type ?? scope.supply?.type,
            ),
            contractCoefficient: unitMonthsOf(scope),
            rows: row ? [row] : [],
            complect: section.complect,
            lt: section.lt ?? NO_LT,
            productNames: [section.title],
        }),
    };
};

/**
 * Сервисы Legal Tech комплекта одним списком. Нужны, когда раздел пришёл без
 * `lt`: какие из них платные, по наполнению не узнать.
 */
export const unsplitLtServices = (
    section: ContractGarantSectionDto,
): string[] =>
    section.lt
        ? []
        : section.complect
              .filter(group => group.type === INFOBLOCK_GROUP_TYPE.LT)
              .flatMap(group => group.value)
              .filter(service => service.checked !== false)
              .map(service => service.name || service.title || '')
              .filter(Boolean);
