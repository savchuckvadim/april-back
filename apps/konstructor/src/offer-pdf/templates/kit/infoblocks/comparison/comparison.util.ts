import type { IComparisonRenderData } from '@app/konstructor/offer-word/lib/comparison-render-data.util';
import type { IOfferWordRenderData } from '@app/konstructor/offer-word/services/render-data-services/offer-render-data.service';

/** Заголовок раздела с таблицей сравнения */
export const COMPARISON_TITLE = 'Сравнение комплектов';
/** Подпись под заголовком: что значит серая ячейка */
export const COMPARISON_LEGEND =
    'Серая ячейка означает, что этого блока в комплекте нет.';
/** Последний раздел таблицы: суммы наборов */
export const COMPARISON_PRICE_TITLE = 'Стоимость';

/** Таблица сравнения этого КП; null — сравнивать нечего, раздела нет */
export const printedComparison = ({
    ComplectsComparison,
}: Pick<
    IOfferWordRenderData,
    'ComplectsComparison'
>): IComparisonRenderData | null => {
    const hasRows = ComplectsComparison?.ComparisonGroups.some(
        group => group.ComparisonRows.length > 0,
    );
    return ComplectsComparison && hasRows ? ComplectsComparison : null;
};

/** Строка «Стоимость» печатается, когда сумма известна хотя бы у одной стороны */
export const hasComparisonPrice = ({
    Left,
    Right,
}: IComparisonRenderData): boolean =>
    Boolean(Left.ComplectSum || Right.ComplectSum);
