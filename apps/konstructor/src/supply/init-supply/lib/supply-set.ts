import type { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import {
    complectSpecificationOf,
    hasCommonLt,
    rowOfSection,
    saleGoodsOf,
    splitComplectsOf,
    unsplitLtServices,
    type SaleGoods,
} from '@app/konstructor/document-generate/lib/sale-set.util';
import type { InitSupplyDto } from '../dto/init-supply.dto';
import { initSupplyForVariant, regionForVariant } from './init-supply-variants';

/** Один комплект набора глазами записи ленты. */
export interface SupplySetComplect {
    title: string;
    /** Заявка глазами комплекта: его название, поставка и наполнение. */
    dto: InitSupplyDto;
    /** Legal Tech одним списком: раздел пришёл без деления на бесплатный и платный. */
    ltServices: string[];
}

/** Набор заявки: вариант комплекта или сборка сделки, у которой вариантов нет. */
export interface SupplySet {
    /** Начало ключа записей набора: по нему повторная отправка находит их в ленте. */
    key: string;
    title: string;
    /** Заявка глазами набора: его договор, поставка, итог и спецификация. */
    dto: InitSupplyDto;
    goods: SaleGoods;
    /** Комплекты набора; один комплект не раскладывается, список пуст. */
    complects: SupplySetComplect[];
    /** Legal Tech описан на весь набор: печатается в записи набора, у комплектов его нет. */
    isLtCommon: boolean;
}

/**
 * Вариант узнаётся по элементу смарта, без элемента по месту в заявке. Элемент
 * повторился: место добавляется и к нему, иначе у двух наборов была бы одна
 * метка и повторная отправка оставила бы в ленте только один из них.
 */
const keysOf = (variants: readonly DocumentVariantDto[]): string[] => {
    const ids = variants.map(({ variantSmartId }) => variantSmartId);
    return ids.map((id, index) => {
        const place = `n${index + 1}`;
        if (!id) return place;
        return ids.indexOf(id) === index ? `v${id}` : `v${id}-${place}`;
    });
};

const complectsOf = (
    dto: InitSupplyDto,
    variant: DocumentVariantDto,
): SupplySetComplect[] =>
    splitComplectsOf(variant).map(section => ({
        title: section.title,
        ltServices: hasCommonLt(variant) ? [] : unsplitLtServices(section),
        dto: {
            ...dto,
            supply: {
                ...dto.supply,
                name:
                    section.supplyName ||
                    rowOfSection(section, variant.rows)?.currentSupply?.name ||
                    dto.supply?.name,
            },
            contractSpecificationState: complectSpecificationOf(
                section,
                variant,
            ),
        },
    }));

/** Поставка набора. У комплектов она разная: названа у каждого из них. */
const commonSupplyOf = (
    { supply }: InitSupplyDto,
    complects: readonly SupplySetComplect[],
): InitSupplyDto['supply'] => {
    const names = new Set(complects.map(({ dto }) => dto.supply?.name));
    return names.size > 1 ? { ...supply, name: '' } : supply;
};

/**
 * Наборы заявки в порядке запроса. Вариантов нет (старый фронт или простая
 * сделка): один набор, он читается из самой заявки. Вариантов несколько:
 * регион остаётся только у тех, чьё наполнение собрано для него.
 */
export const supplySetsOf = (dto: InitSupplyDto): SupplySet[] => {
    const variants = dto.variants ?? [];
    if (!variants.length) {
        return [
            {
                key: 'n1',
                title: '',
                dto,
                goods: { rows: [], isCollapsed: false },
                complects: [],
                isLtCommon: false,
            },
        ];
    }
    const keys = keysOf(variants);
    return variants.map((variant, index) => {
        const own = initSupplyForVariant(dto, variant);
        const view =
            variants.length > 1
                ? { ...own, region: regionForVariant(dto.region, variant) }
                : own;
        const complects = complectsOf(view, variant);
        return {
            key: keys[index],
            title: variant.title || `Набор ${index + 1}`,
            dto: { ...view, supply: commonSupplyOf(view, complects) },
            goods: saleGoodsOf(variant),
            complects,
            isLtCommon: hasCommonLt(variant),
        };
    });
};
