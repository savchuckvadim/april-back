import type { OfferComparisonSideDto } from '@app/konstructor/document-generate';
import type {
    ComparisonRow,
    ComparisonSection,
} from '@app/konstructor/document-generate/infoblocks/utils/complect-comparison.util';
import {
    isLicenceRow,
    productTermOf,
} from '@app/konstructor/document-generate/lib/product-term.util';
import {
    formatMoney,
    getCaseMonthes,
} from '@app/konstructor/document-generate/lib/rubles.util';

/** Колонка таблицы сравнения: шапка и строка «Стоимость» */
export interface IComparisonSideRenderData {
    /** Название комплекта */
    ComplectTitle: string;
    /** Подпись поставки комплекта; пусто, если не передана */
    ComplectSupplyName: string;
    /** Сумма набора в том же виде, что в таблице цен; пусто, если итог не передан */
    ComplectSum: string;
    /** Срок, за который посчитана сумма: «12 месяцев»; пусто, если итога или срока нет */
    ComplectTerm: string;
}

/**
 * Строка таблицы сравнения. Пустое название — блока на этой стороне нет, ячейка
 * закрашивается серым. Метки нужны Word-шаблону: цвет ячейки он сам не меняет,
 * поэтому выбирает ими одну из трёх заранее нарисованных строк.
 */
export interface IComparisonRowRenderData {
    LeftName: string;
    RightName: string;
    IsBoth: boolean;
    IsLeftOnly: boolean;
    IsRightOnly: boolean;
}

/** Раздел таблицы сравнения: группа инфоблоков и её строки */
export interface IComparisonGroupRenderData {
    ComparisonGroupName: string;
    ComparisonRows: IComparisonRowRenderData[];
}

/** Таблица сравнения двух наполнений */
export interface IComparisonRenderData {
    Left: IComparisonSideRenderData;
    Right: IComparisonSideRenderData;
    ComparisonGroups: IComparisonGroupRenderData[];
}

/** «12 месяцев»; у суммы без срока — пусто */
const termOf = (
    total: NonNullable<OfferComparisonSideDto['total']>,
): string => {
    const { months } = productTermOf(
        total.price.quantity,
        total.product.contractCoefficient,
        isLicenceRow(total),
    );
    return months > 0 ? `${months} ${getCaseMonthes(months)}` : '';
};

const toSide = (
    { title, supplyName, total }: OfferComparisonSideDto,
    number: number,
): IComparisonSideRenderData => ({
    ComplectTitle: title.trim() || `Комплект ${number}`,
    ComplectSupplyName: supplyName?.trim() ?? '',
    ComplectSum: total ? formatMoney(total.price.sum) : '',
    ComplectTerm: total ? termOf(total) : '',
});

const toRow = ({ left, right }: ComparisonRow): IComparisonRowRenderData => ({
    LeftName: left ?? '',
    RightName: right ?? '',
    IsBoth: left !== null && right !== null,
    IsLeftOnly: right === null,
    IsRightOnly: left === null,
});

/** Данные таблицы сравнения для шаблонов из сторон запроса и готовых разделов */
export const toComparisonRenderData = (
    left: OfferComparisonSideDto,
    right: OfferComparisonSideDto,
    sections: readonly ComparisonSection[],
): IComparisonRenderData => ({
    Left: toSide(left, 1),
    Right: toSide(right, 2),
    ComparisonGroups: sections.map(({ name, rows }) => ({
        ComparisonGroupName: name,
        ComparisonRows: rows.map(toRow),
    })),
});
