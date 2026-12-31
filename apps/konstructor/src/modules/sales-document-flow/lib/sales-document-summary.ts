import {
    SALES_DOCUMENT_KIND,
    SalesDocumentKind,
} from '@lib/queue/constants/sales-document-event-job';
import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { generalRowsOf, SalesDocumentSource } from './sales-document-source';

/** Подпись документа в начале текста: КП со счётом называется по КП. */
const labelOf = (kinds: readonly SalesDocumentKind[]): string => {
    if (kinds.includes(SALES_DOCUMENT_KIND.offer)) return 'КП';
    if (kinds.includes(SALES_DOCUMENT_KIND.contract)) return 'Договор';
    if (kinds.includes(SALES_DOCUMENT_KIND.supply)) return 'Поставка';
    return 'Счёт';
};

/** Сумма для текста: тысячи через пробел, копейки запятой и только если они есть. */
export const formatRubles = (value: number): string => {
    const [integer, fraction] = value.toFixed(2).split('.');
    const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return fraction === '00' ? grouped : `${grouped},${fraction}`;
};

const clean = (value: string | null | undefined): string =>
    (value ?? '').trim();

/** Комплекты документа: строки Гаранта общего набора, иначе его первая строка. */
const complectRowsOf = (source: SalesDocumentSource): ProductRowDto[] => {
    const garants = (source.sets?.general ?? [])
        .flatMap(set => set?.rows?.garant ?? [])
        .filter(Boolean);
    return garants.length ? garants : generalRowsOf(source).slice(0, 1);
};

/**
 * «Комплект, поставка» одного документа; пусто, когда назвать нечем. Комплектов
 * в наборе несколько — названы все: «Гарант-Бухгалтер + Гарант-Юрист, Интернет 5 ОД».
 */
const titleOf = (source: SalesDocumentSource): string => {
    const rows = complectRowsOf(source);
    const names = rows
        .map(row => clean(row.alternativeName) || clean(row.name))
        .filter(Boolean);
    const complect =
        [...new Set(names)].join(' + ') ||
        clean(source.title) ||
        clean(source.total?.name);
    const supply =
        clean(source.supply?.name) ||
        clean(rows[0]?.supply?.name) ||
        clean(source.total?.supply?.name);
    return [complect, supply].filter(Boolean).join(', ');
};

/**
 * Короткий текст для комментария и «Истории»: «КП: <комплект>, <поставка>,
 * <сумма> ₽». Документов несколько (по участнику): комплекты через «;», сумма
 * общая. Назвать нечем и суммы нет: только подпись документа.
 */
export const describeSalesDocument = (
    kinds: readonly SalesDocumentKind[],
    sources: readonly SalesDocumentSource[],
    sum: number | undefined,
): string => {
    const titles = [...new Set(sources.map(titleOf).filter(Boolean))];
    const parts = [
        titles.join('; '),
        sum === undefined ? '' : `${formatRubles(sum)} ₽`,
    ].filter(Boolean);
    return parts.length
        ? `${labelOf(kinds)}: ${parts.join(', ')}`
        : labelOf(kinds);
};
