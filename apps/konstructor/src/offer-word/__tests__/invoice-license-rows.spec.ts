import { ProductTypeEnum } from '@app/konstructor/document-generate/dto/product/product.dto';
import type { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { DocumentProductRowService } from '@app/konstructor/document-generate/product-rows/product-row.service';
import { DocumentTotalRowService } from '@app/konstructor/document-generate/product-rows/total-row.service';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import {
    licenseInvoiceRows,
    licenseInvoiceTotal,
} from '../lib/invoice-license-rows.util';
import { InvoiceRenderDataService } from '../services/render-data-services/invoice-render-data.service';
import {
    OfferRenderPriceService,
    type IProductRenderItemData,
    type ITotalRowItemRenderData,
} from '../services/render-data-services/offer-render-price.service';
import type { InvoiceBuildRequest } from '../types/invoice-build-request.type';

const row = {
    ProductName: 'Гарант-Бухгалтер',
    ProductByContractName: 'Лицензия Гарант-Бухгалтер Интернет версия',
    ProductMeasure: 'лиц. 12 мес.',
} as IProductRenderItemData;

describe('лицензия в счёте: срок в наименовании, единица «шт.»', () => {
    it.each([
        [6, 'на 6 месяцев'],
        [12, 'на 12 месяцев'],
        [24, 'на 24 месяца'],
    ])('срок %i', (months, term) => {
        const [result] = licenseInvoiceRows([row], CONTRACT_LTYPE.LIC, months);
        expect(result.ProductByContractName).toBe(
            `${row.ProductByContractName} ${term}`,
        );
        expect(result.ProductMeasure).toBe('шт.');
        expect(result.ProductName).toBe(row.ProductName);
    });

    it('лицензия без своего срока: наименование прежнее, единица «шт.»', () => {
        const [result] = licenseInvoiceRows([row], CONTRACT_LTYPE.LIC, 1);
        expect(result.ProductByContractName).toBe(row.ProductByContractName);
        expect(result.ProductMeasure).toBe('шт.');
    });

    it.each([
        'Лицензия на 12 мес. Гарант-Бухгалтер',
        'До конца действия основного комплекта ГАРАНТ + Академия. Объем доступа к Академии 96 часов',
    ])('срок уже назван, второй раз не пишется: %s', name => {
        const [result] = licenseInvoiceRows(
            [{ ...row, ProductByContractName: name }],
            CONTRACT_LTYPE.LIC,
            12,
        );
        expect(result.ProductByContractName).toBe(name);
        expect(result.ProductMeasure).toBe('шт.');
    });

    it('другие договоры не меняются', () => {
        expect(licenseInvoiceRows([row], CONTRACT_LTYPE.ABON, 12)).toEqual([
            row,
        ]);
        expect(licenseInvoiceRows([row], CONTRACT_LTYPE.SERVICE, 1)).toEqual([
            row,
        ]);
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

/** Строка набора: год лицензии, единица портала «лиц. 12 мес.». */
const priced = (
    name: string,
    productType: ProductTypeEnum,
    productName: string,
): ProductRowDto =>
    ({
        name,
        productType,
        price: {
            default: 120000,
            current: 120000,
            quantity: 1,
            sum: 120000,
            month: 10000,
            measure: { name: 'лиц. 12 мес.' },
            discount: { precent: 1, amount: 0, current: 'percent' },
        },
        product: {
            name,
            type: productType,
            contractCoefficient: 12,
            quantityForKp: '',
            contract: { contract: { productName } },
        },
        supply: { name: 'Интернет 1 ОД', forkp: 'Интернет версия' },
    }) as unknown as ProductRowDto;

const ACADEMY =
    'Корпоративная платформа «Академия ГАРАНТ». Объем доступа 384 ч.';

const request = (
    contractType: CONTRACT_LTYPE,
    productName: string,
): InvoiceBuildRequest =>
    ({
        domain: 'example.bitrix24.ru',
        userId: 1,
        providerId: 1,
        clientType: ClientTypeEnum.ORG,
        supply: { type: 'internet' },
        recipient: {},
        contractType,
        contract: { aprilName: productName, prepayment: 12 },
        sets: {
            general: [
                {
                    id: 0,
                    show: true,
                    rows: {
                        garant: [
                            priced(
                                'Гарант-Бухгалтер',
                                ProductTypeEnum.garant,
                                productName,
                            ),
                        ],
                        star: [
                            priced(
                                ACADEMY,
                                ProductTypeEnum.academy,
                                productName,
                            ),
                        ],
                    },
                    total: [
                        priced('Итого', ProductTypeEnum.garant, productName),
                    ],
                },
            ],
            alternative: [],
        },
        invoice: { needGeneralInvoice: true, needManyInvoices: false },
    }) as unknown as InvoiceBuildRequest;

/**
 * Один расчёт на оба формата: Word-шаблон берёт из него
 * {ProductByContractName} и {ProductMeasure}, PDF — те же поля.
 */
describe('данные счёта для Word и PDF', () => {
    const service = new InvoiceRenderDataService(
        { findById: jest.fn().mockResolvedValue({ withTax: false }) } as never,
        new OfferRenderPriceService(
            new DocumentTotalRowService(),
            new DocumentProductRowService(),
        ),
        { renderProviderRq: jest.fn().mockReturnValue({}) } as never,
        { getData: jest.fn().mockReturnValue({}) } as never,
    );
    const cells = async (contractType: CONTRACT_LTYPE, productName: string) => {
        const { prices } = await service.getInvoiceRenderData(
            request(contractType, productName),
        );
        return prices[0].rows.ProductRows.map(item => [
            item.ProductByContractName,
            item.ProductMeasure,
        ]);
    };

    it('лицензия на год: срок и «шт.» у комплекта и у Академии', async () => {
        await expect(cells(CONTRACT_LTYPE.LIC, 'Лицензия')).resolves.toEqual([
            ['Лицензия Гарант-Бухгалтер Интернет версия на 12 месяцев', 'шт.'],
            [`${ACADEMY} Интернет версия на 12 месяцев`, 'шт.'],
        ]);
    });

    it('абонемент на год: как было', async () => {
        await expect(cells(CONTRACT_LTYPE.ABON, 'Абонемент')).resolves.toEqual([
            ['Абонемент Гарант-Бухгалтер Интернет версия', 'лиц. 12 мес.'],
            [`${ACADEMY} Интернет версия`, 'лиц. 12 мес.'],
        ]);
    });
});
