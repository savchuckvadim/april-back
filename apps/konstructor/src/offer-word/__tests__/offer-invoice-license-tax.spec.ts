import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { DocumentProductRowService } from '@app/konstructor/document-generate/product-rows/product-row.service';
import { DocumentTotalRowService } from '@app/konstructor/document-generate/product-rows/total-row.service';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { ContractDto } from '@app/konstructor/dto/contract.dto';
import { invoiceTotalLines } from '../../offer-pdf/invoice/lib/invoice-pdf-lines.util';
import { InvoiceBuildRequest } from '../types/invoice-build-request.type';
import { InvoiceRenderDataService } from '../services/render-data-services/invoice-render-data.service';
import { OfferRenderDataService } from '../services/render-data-services/offer-render-data.service';
import { OfferRenderPriceService } from '../services/render-data-services/offer-render-price.service';
import { OfferRenderGeneralProductService } from '../services/render-data-services/offer-render-general-product.service';
import { OfferRenderInput } from '../types/offer-render-input.type';

/** Строка набора и «Итого»: 6 месяцев по 8187, сумма 49122 (с налогом 5/105 = 2339.14). */
const priced = (name: string): ProductRowDto =>
    ({
        name,
        shortName: name,
        price: {
            default: 8187,
            current: 8187,
            quantity: 6,
            sum: 49122,
            month: 8187,
            measure: { name: 'мес.' },
            discount: { precent: 1, amount: 0, current: 'percent' },
        },
        product: {
            name,
            contractCoefficient: 1,
            quantityForKp: '',
            contract: { contract: null },
        },
        supply: { name: 'Интернет 1 ОД', forkp: '' },
        currentSupply: { name: 'Интернет 1 ОД', quantityForKp: '' },
    }) as unknown as ProductRowDto;

const contract = Object.assign(new ContractDto(), {
    aprilName: 'Информационное обслуживание',
    bitrixName: 'Информационное обслуживание',
    prepayment: 1,
});

const priceService = () =>
    new OfferRenderPriceService(
        new DocumentTotalRowService(),
        new DocumentProductRowService(),
    );

/** Поставщик на НДС: признак лицензии должен перебить его в КП и счёте. */
const taxPayer = { findById: jest.fn().mockResolvedValue({ withTax: true }) };
const nonPayer = { findById: jest.fn().mockResolvedValue({ withTax: false }) };

const invoiceRequest = (contractType: CONTRACT_LTYPE): InvoiceBuildRequest =>
    ({
        domain: 'gsr.bitrix24.ru',
        userId: 1,
        providerId: 12,
        clientType: ClientTypeEnum.ORG,
        supply: { type: 'internet' },
        recipient: {},
        contractType,
        contract,
        sets: {
            general: [
                {
                    id: 0,
                    show: true,
                    rows: { garant: [priced('Гарант')] },
                    total: [priced('Итого')],
                },
            ],
            alternative: [],
        },
        invoice: { needGeneralInvoice: true, needManyInvoices: false },
    }) as unknown as InvoiceBuildRequest;

const invoiceService = (provider: typeof taxPayer) =>
    new InvoiceRenderDataService(
        provider as never,
        priceService(),
        { renderProviderRq: jest.fn().mockReturnValue({}) } as never,
        { getData: jest.fn().mockReturnValue({}) } as never,
    );

const offerRequest = (contractType: CONTRACT_LTYPE): OfferRenderInput =>
    ({
        providerId: 12,
        contractType,
        complect: [],
        rows: [priced('Гарант')],
        sets: { general: [], alternative: [] },
        contract,
        total: priced('Итого'),
    }) as unknown as OfferRenderInput;

const offerService = (provider: typeof taxPayer) =>
    new OfferRenderDataService(
        provider as never,
        { renderInfoblocks: jest.fn().mockResolvedValue({}) } as never,
        priceService(),
        new OfferRenderGeneralProductService(
            new DocumentTotalRowService(),
            new DocumentProductRowService(),
        ),
        { renderProviderRq: jest.fn().mockReturnValue({}) } as never,
        { getData: jest.fn().mockReturnValue({}) } as never,
        { getData: jest.fn().mockReturnValue({}) } as never,
    );

describe('счёт: НДС по поставщику и виду договора', () => {
    it('услуги, поставщик на НДС: налог в итоге и в строках, подпись «Налог (НДС 5%)»', async () => {
        const data = await invoiceService(taxPayer).getInvoiceRenderData(
            invoiceRequest(CONTRACT_LTYPE.SERVICE),
        );
        const [price] = data.prices;
        const total = price.total.TotalRow[0];

        expect(total.TotalTaxInvoiceInfo).toBe('Налог (НДС 5%)');
        expect(total.TaxSum).toBe('2339.14');
        expect(price.rows.ProductRows[0].ProductTaxSum).toBe('2339.14');
        expect(invoiceTotalLines(total, 1)?.tax).toBe(
            'Налог (НДС 5%): 2339.14 руб.',
        );
    });

    it('лицензия, поставщик на НДС: без НДС в итоге, в строках и в подписи', async () => {
        const data = await invoiceService(taxPayer).getInvoiceRenderData(
            invoiceRequest(CONTRACT_LTYPE.LIC),
        );
        const [price] = data.prices;
        const total = price.total.TotalRow[0];

        expect(total.TotalTaxInvoiceInfo).toBe('Без налога (НДС)');
        expect(total.TaxSum).toBe('');
        expect(total.TaxSumString).toBe('');
        expect(total.TotalFullString).not.toContain('НДС');
        expect(price.rows.ProductRows[0].ProductTaxSum).toBe('');
        expect(price.rows.ProductRows[0].ProductTaxSumString).toBe('');
        // PDF-счёт печатает те же готовые строки
        expect(invoiceTotalLines(total, 1)?.tax).toBe('Без налога (НДС)');
    });

    it('услуги, поставщик без НДС: без налога и в строках', async () => {
        const data = await invoiceService(nonPayer).getInvoiceRenderData(
            invoiceRequest(CONTRACT_LTYPE.SERVICE),
        );
        const [price] = data.prices;

        expect(price.total.TotalRow[0].TotalTaxInvoiceInfo).toBe(
            'Без налога (НДС)',
        );
        expect(price.rows.ProductRows[0].ProductTaxSum).toBe('');
    });
});

describe('КП (Word и PDF): НДС по поставщику и виду договора', () => {
    it('услуги, поставщик на НДС: налог в итоге и в строках', async () => {
        const data = await offerService(taxPayer).getOfferRenderData(
            offerRequest(CONTRACT_LTYPE.SERVICE),
        );
        const total = data.TotalRow?.[0];

        expect(total?.TotalTaxInvoiceInfo).toBe('Налог (НДС 5%)');
        expect(total?.TaxSum).toBe('2339.14');
        expect(data.ProductRows[0].ProductTaxSum).toBe('2339.14');
    });

    it('лицензия, поставщик на НДС: без НДС в итоге и в строках', async () => {
        const data = await offerService(taxPayer).getOfferRenderData(
            offerRequest(CONTRACT_LTYPE.LIC),
        );
        const total = data.TotalRow?.[0];

        expect(total?.TotalTaxInvoiceInfo).toBe('Без налога (НДС)');
        expect(total?.TaxSum).toBe('');
        expect(total?.TotalFullString).not.toContain('НДС');
        expect(data.ProductRows[0].ProductTaxSum).toBe('');
        expect(data.ProductRows[0].ProductTaxSumString).toBe('');
    });

    it('абонемент, поставщик на НДС: налог начисляется (не лицензия)', async () => {
        const data = await offerService(taxPayer).getOfferRenderData(
            offerRequest(CONTRACT_LTYPE.ABON),
        );

        expect(data.TotalRow?.[0].TotalTaxInvoiceInfo).toBe('Налог (НДС 5%)');
    });
});
