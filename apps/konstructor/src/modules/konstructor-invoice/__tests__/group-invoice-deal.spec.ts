import { groupInvoiceDeal } from '../lib/group-invoice-deal';
import {
    INVOICE_STATUS,
    INVOICE_SET_KIND,
    InvoiceStatus,
    IssuedInvoice,
} from '../type/konstructor-invoice.type';

const invoice = (
    number: string,
    sum: number,
    status: InvoiceStatus,
    paidSum: number | null = null,
): IssuedInvoice => ({
    id: number,
    portalId: 1,
    domain: 'gsr.bitrix24.ru',
    dealId: 23398,
    variantSmartId: null,
    providerRqId: 15,
    providerName: 'ООО фирма «Апрель»',
    providerInn: '2629006843',
    number,
    issuedAt: new Date('2026-12-06'),
    clientInn: '262900156801',
    clientName: 'Аудио_тест',
    clientType: 'fiz',
    sum,
    setKind: INVOICE_SET_KIND.general,
    setIndex: 0,
    complectCode: null,
    complectTitle: null,
    contractType: null,
    supplyTitle: null,
    rows: [],
    fileUrl: null,
    status,
    paidAt: null,
    paidSum,
    userId: null,
    managerUserId: null,
    fingerprint: null,
    version: 1,
    supersededAt: null,

    diskFileId: null,

    cancelledAt: null,

    cancelledByUserId: null,
    snapshot: null,
});

describe('groupInvoiceDeal', () => {
    it('шапка из свежего счёта, суммы без отменённых, оплаты по оплаченным', () => {
        const group = groupInvoiceDeal([
            invoice('111-7424', 37000, INVOICE_STATUS.paid, 37000),
            invoice('111-7424-1', 12000, INVOICE_STATUS.issued),
            invoice('111-7424-2', 5000, INVOICE_STATUS.cancelled),
        ]);

        expect(group).toMatchObject({
            dealId: 23398,
            clientName: 'Аудио_тест',
            clientType: 'fiz',
            totalSum: 49000,
            paidSum: 37000,
            issuedCount: 3,
            paidCount: 1,
        });
        expect(group?.invoices).toHaveLength(3);
    });

    it('пустой список — группы нет', () => {
        expect(groupInvoiceDeal([])).toBeNull();
    });
});
