import { getCaseMonthes } from '@app/konstructor/document-generate/lib/rubles.util';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import type {
    IProductRenderItemData,
    ITotalRowItemRenderData,
} from '../services/render-data-services/offer-render-price.service';

/** Единица лицензии в счёте. */
export const INVOICE_LICENSE_MEASURE = 'шт.';

/** «на 12 месяцев»; лицензия без своего срока (договор «Лицензионный»): пусто. */
export const licenseTermText = (months: number): string =>
    months > 1 ? `на ${months} ${getCaseMonthes(months)}` : '';

/**
 * Наименование уже называет срок: договор портала («… на 12 мес.») или пакет
 * Академии «До конца действия основного комплекта». Второй раз он не нужен.
 */
const hasTerm = (name: string): boolean =>
    /\d+\s*мес|до конца действия/i.test(name);

const withTerm = (name: string, term: string): string =>
    !term || hasTerm(name) ? name : [name, term].filter(Boolean).join(' ');

/**
 * Лицензия в счёте (решение владельца 28.12.2026): срок стоит в наименовании,
 * единица всегда «шт.», у всех строк счёта, Академия в том числе. Остальные
 * виды договора остаются как есть. Только подписи счёта (Word и PDF): КП,
 * договор и товары сделки единицу не меняют.
 */
export const licenseInvoiceRows = (
    rows: readonly IProductRenderItemData[],
    contractType: CONTRACT_LTYPE,
    months: number,
): IProductRenderItemData[] => {
    if (contractType !== CONTRACT_LTYPE.LIC) return [...rows];
    const term = licenseTermText(months);
    return rows.map(row => ({
        ...row,
        ProductMeasure: INVOICE_LICENSE_MEASURE,
        ProductByContractName: withTerm(row.ProductByContractName ?? '', term),
    }));
};

/** Единица «Итого» счёта по лицензии. */
export const licenseInvoiceTotal = (
    total: ITotalRowItemRenderData,
    contractType: CONTRACT_LTYPE,
): ITotalRowItemRenderData =>
    contractType === CONTRACT_LTYPE.LIC
        ? { ...total, TotalMeasure: INVOICE_LICENSE_MEASURE }
        : total;
