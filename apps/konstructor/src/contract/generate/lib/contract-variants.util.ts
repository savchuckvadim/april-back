import { BadRequestException } from '@nestjs/common';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { mergeTotals } from '../../../offer-word/multi/lib/variants/merge-document-variants';

/** Режим «все варианты одним договором» начинается с двух вариантов. */
export const MIN_VARIANTS_FOR_MULTI_SPECIFICATION = 2;

/** Варианты запроса, когда они печатаются разными спецификациями; иначе null. */
export const multiSpecificationVariants = (
    variants: readonly DocumentVariantDto[] | null | undefined,
): DocumentVariantDto[] | null =>
    variants && variants.length >= MIN_VARIANTS_FOR_MULTI_SPECIFICATION
        ? [...variants]
        : null;

/** Срок договора варианта в месяцах: количество итоговой строки × месяцев в единице. */
export const variantTermMonths = (total: ProductRowDto): number => {
    const quantity = Number(total.price?.quantity) || 0;
    const coefficient = Number(total.product?.contractCoefficient) || 1;
    return Number((quantity * coefficient).toFixed(2));
};

const SUPPLY_TYPE_LABEL: Record<string, string> = {
    internet: 'интернет',
    proxima: 'проксима',
};

const supplyLabel = (variant: DocumentVariantDto): string =>
    SUPPLY_TYPE_LABEL[variant.supply?.type] ??
    (variant.supply?.type || 'не указан');

const variantLabel = (variant: DocumentVariantDto, index: number): string =>
    `«${variant.title?.trim() || `Вариант ${index + 1}`}»`;

/**
 * Один договор — один срок и один вид поставки. Фронт отсекает такие наборы
 * вариантов сам, здесь страховка: расхождение даёт ответ 400 с понятным
 * текстом. Так в договор не попадут цифры одного варианта под условиями другого.
 */
export const assertVariantsFitOneContract = (
    variants: readonly DocumentVariantDto[],
): void => {
    const [first, ...rest] = variants;
    if (!first) return;

    const firstTerm = variantTermMonths(first.total);
    const firstSupply = supplyLabel(first);

    rest.forEach((variant, offset) => {
        const index = offset + 1;
        const term = variantTermMonths(variant.total);
        if (term !== firstTerm) {
            throw new BadRequestException(
                `Варианты ${variantLabel(first, 0)} и ${variantLabel(variant, index)} нельзя объединить в один договор: срок у них разный (${firstTerm} и ${term} мес.). Выберите варианты с одним сроком.`,
            );
        }
        const supply = supplyLabel(variant);
        if (supply !== firstSupply) {
            throw new BadRequestException(
                `Варианты ${variantLabel(first, 0)} и ${variantLabel(variant, index)} нельзя объединить в один договор: вид поставки у них разный (${firstSupply} и ${supply}). Выберите варианты с одним видом поставки.`,
            );
        }
    });
};

/** Общая итоговая строка вариантов: суммы складываются, срок и поставка от первого. */
export const mergedVariantsTotal = (
    variants: readonly DocumentVariantDto[],
): ProductRowDto => mergeTotals(variants.map(variant => variant.total)).total;
