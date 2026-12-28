import { ProductTypeEnum } from '@app/konstructor/document-generate/dto/product/product.dto';
import type { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import {
    licenseInvoiceRows,
    licenseInvoiceTotal,
} from '../lib/invoice-license-rows.util';
import type {
    IProductRenderItemData,
    ITotalRowItemRenderData,
} from '../services/render-data-services/offer-render-price.service';

const row = {
    ProductName: 'Гарант-Бухгалтер',
    ProductByContractName: 'Лицензия Гарант-Бухгалтер Интернет версия',
    ProductMeasure: 'лиц. 12 мес.',
} as IProductRenderItemData;
const garant = { productType: ProductTypeEnum.garant } as ProductRowDto;
const academy = { productType: ProductTypeEnum.academy } as ProductRowDto;

describe('лицензия в счёте: срок в наименовании, единица «шт.»', () => {
    it.each([
        [6, 'на 6 месяцев'],
        [12, 'на 12 месяцев'],
        [24, 'на 24 месяца'],
    ])('срок %i', (months, term) => {
        const [result] = licenseInvoiceRows(
            [row],
            [garant],
            CONTRACT_LTYPE.LIC,
            months,
        );
        expect(result.ProductByContractName).toBe(
            `${row.ProductByContractName} ${term}`,
        );
        expect(result.ProductMeasure).toBe('шт.');
        expect(result.ProductName).toBe(row.ProductName);
    });

    it('лицензия без своего срока: наименование прежнее, единица «шт.»', () => {
        const [result] = licenseInvoiceRows(
            [row],
            [garant],
            CONTRACT_LTYPE.LIC,
            1,
        );
        expect(result.ProductByContractName).toBe(row.ProductByContractName);
        expect(result.ProductMeasure).toBe('шт.');
    });

    it('срок уже есть в названии договора: второй раз не пишется', () => {
        const named = {
            ...row,
            ProductByContractName: 'Лицензия на 12 мес. Гарант-Бухгалтер',
        };
        const [result] = licenseInvoiceRows(
            [named],
            [garant],
            CONTRACT_LTYPE.LIC,
            12,
        );
        expect(result.ProductByContractName).toBe(named.ProductByContractName);
        expect(result.ProductMeasure).toBe('шт.');
    });

    it('академия и другие договоры не меняются', () => {
        expect(
            licenseInvoiceRows([row], [academy], CONTRACT_LTYPE.LIC, 12),
        ).toEqual([row]);
        expect(
            licenseInvoiceRows([row], [garant], CONTRACT_LTYPE.ABON, 12),
        ).toEqual([row]);
    });

    it('«Итого»: «шт.» только у лицензии', () => {
        const total = {
            TotalMeasure: 'лиц. 12 мес.',
        } as ITotalRowItemRenderData;
        expect(
            licenseInvoiceTotal(total, CONTRACT_LTYPE.LIC).TotalMeasure,
        ).toBe('шт.');
        expect(licenseInvoiceTotal(total, CONTRACT_LTYPE.SERVICE)).toBe(total);
    });
});
