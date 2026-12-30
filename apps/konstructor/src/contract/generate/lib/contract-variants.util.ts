import { UserInputException } from '@lib/core/filters/user-input.exception';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import {
    normalizeContractMonths,
    usesContractMonths,
} from '@app/konstructor/document-generate/lib/contract-months.util';
import {
    isLicenceRow,
    productTermOf,
} from '@app/konstructor/document-generate/lib/product-term.util';
import { mergeTotals } from '../../../offer-word/multi/lib/variants/merge-document-variants';
import type { ContractGenerateDto } from '../dto/contract-generate.dto';

/** Режим «все варианты одним договором» начинается с двух вариантов. */
export const MIN_VARIANTS_FOR_MULTI_SPECIFICATION = 2;

/** Варианты запроса, когда они печатаются разными спецификациями; иначе null. */
export const multiSpecificationVariants = (
    variants: readonly DocumentVariantDto[] | null | undefined,
): DocumentVariantDto[] | null =>
    variants && variants.length >= MIN_VARIANTS_FOR_MULTI_SPECIFICATION
        ? [...variants]
        : null;

/** Срок договора варианта в месяцах по итоговой строке: три лицензии на год дают год. */
export const variantTermMonths = (total: ProductRowDto): number => {
    const quantity = Number(total.price?.quantity) || 0;
    const unitMonths = Number(total.product?.contractCoefficient) || 1;
    const { months } = productTermOf(quantity, unitMonths, isLicenceRow(total));
    return Number(months.toFixed(2));
};

/** Поля запроса, от которых зависит срок договора. */
type ContractTermFields = Pick<
    ContractGenerateDto,
    'clientType' | 'contractType' | 'contractMonths'
>;

/** Договор услуг бюджетника: срок задают даты, количество товара у вариантов своё. */
const isTermFromDates = (dto: ContractTermFields): boolean =>
    usesContractMonths(dto.clientType, dto.contractType) &&
    normalizeContractMonths(dto.contractMonths) !== null;

const SUPPLY_TYPE_LABEL: Record<string, string> = {
    internet: 'интернет',
    proxima: 'проксима',
};

const supplyLabel = (variant: DocumentVariantDto): string =>
    SUPPLY_TYPE_LABEL[variant.supply?.type] ??
    (variant.supply?.type || 'не указан');

const contractLabel = ({ contract }: DocumentVariantDto): string =>
    contract?.aprilName || contract?.code || 'не указан';

const variantLabel = (variant: DocumentVariantDto, index: number): string =>
    `«${variant.title?.trim() || `Вариант ${index + 1}`}»`;

/**
 * Один договор — один вид договора, один срок и один вид поставки. Фронт
 * отсекает такие наборы вариантов сам, здесь страховка: расхождение даёт ответ
 * 400, менеджер видит его текст (поэтому UserInputException). Так в договор не
 * попадут цифры одного варианта под условиями другого.
 */
export const assertVariantsFitOneContract = (
    variants: readonly DocumentVariantDto[],
    dto: ContractTermFields,
): void => {
    const [first, ...rest] = variants;
    if (!first) return;

    rest.forEach((variant, offset) => {
        const pair = [first, variant];
        const names = `${variantLabel(first, 0)} и ${variantLabel(variant, offset + 1)}`;
        const refuse = (what: string, values: string, same: string): never => {
            throw new UserInputException(
                `Варианты ${names} нельзя объединить в один договор: ${what} у них разный (${values}). Выберите варианты с ${same}.`,
            );
        };

        if (variant.contract?.code !== first.contract?.code) {
            refuse(
                'вид договора',
                pair.map(contractLabel).join(' и '),
                'одним видом договора',
            );
        }
        const terms = pair.map(item => variantTermMonths(item.total));
        if (terms[0] !== terms[1] && !isTermFromDates(dto)) {
            refuse('срок', `${terms.join(' и ')} мес.`, 'одним сроком');
        }
        const supplies = pair.map(supplyLabel);
        if (supplies[0] !== supplies[1]) {
            refuse(
                'вид поставки',
                supplies.join(' и '),
                'одним видом поставки',
            );
        }
    });
};

/**
 * Название договора для имени файла: у общего договора — короткие имена
 * товаров всех вариантов без повторов, иначе короткое имя набора.
 */
export const contractTitle = (
    total: ProductRowDto,
    variants: readonly DocumentVariantDto[] | null,
): string => {
    if (!variants) return total.shortName;
    const names = variants.flatMap(variant =>
        variant.rows.map(row => row.shortName),
    );
    return [...new Set(names)].filter(Boolean).join(' + ');
};

/**
 * Общая итоговая строка вариантов: суммы складываются, срок и поставка от
 * первого. Лицензий у вариантов бывает разное число, общей цены за штуку тогда
 * нет: итог идёт одной единицей по цене всех лицензий.
 */
export const mergedVariantsTotal = (
    variants: readonly DocumentVariantDto[],
): ProductRowDto => {
    const totals = variants.map(variant => variant.total);
    const { total } = mergeTotals(totals);
    const { price } = total;
    const isSameCount = totals.every(
        item => item.price.quantity === price.quantity,
    );
    return isSameCount || !isLicenceRow(total)
        ? total
        : { ...total, price: { ...price, quantity: 1, current: price.sum } };
};
