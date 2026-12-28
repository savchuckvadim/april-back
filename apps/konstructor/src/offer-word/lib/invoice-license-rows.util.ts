import { ProductTypeEnum } from '@app/konstructor/document-generate/dto/product/product.dto';
import type { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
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

/** Название договора портала уже называет срок: второй раз он не нужен. */
const hasTerm = (name: string): boolean => /\d+\s*мес/i.test(name);

const isAcademy = (row: ProductRowDto | undefined): boolean =>
    row?.productType === ProductTypeEnum.academy ||
    row?.product?.type === ProductTypeEnum.academy;

/**
 * Лицензия в счёте (решение владельца 28.12.2026): срок стоит в наименовании,
 * единица всегда «шт.». Остальные виды договора и академия остаются как есть.
 * Только подписи счёта: КП, договор и товары сделки единицу не меняют.
 * `source` идёт в том же порядке, что `rows`.
 */
export const licenseInvoiceRows = (
    rows: readonly IProductRenderItemData[],
    source: readonly ProductRowDto[],
    contractType: CONTRACT_LTYPE,
    months: number,
): IProductRenderItemData[] => {
    if (contractType !== CONTRACT_LTYPE.LIC) return [...rows];
    const term = licenseTermText(months);
    return rows.map((row, index) =>
        isAcademy(source[index])
            ? row
            : {
                  ...row,
                  ProductMeasure: INVOICE_LICENSE_MEASURE,
                  ProductByContractName: hasTerm(
                      row.ProductByContractName ?? '',
                  )
                      ? row.ProductByContractName
                      : [row.ProductByContractName, term]
                            .filter(Boolean)
                            .join(' '),
              },
    );
};

/** Единица «Итого» счёта по лицензии. */
export const licenseInvoiceTotal = (
    total: ITotalRowItemRenderData,
    contractType: CONTRACT_LTYPE,
): ITotalRowItemRenderData =>
    contractType === CONTRACT_LTYPE.LIC
        ? { ...total, TotalMeasure: INVOICE_LICENSE_MEASURE }
        : total;
