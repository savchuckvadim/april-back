import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    type IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';

export const DOMAIN = 'april-garant.bitrix24.ru';
export const INVOICE_ID = '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10';
export const INN_APRIL = '2629006843';

/** Счёт физлица, выданный ООО «Апрель», без оплат. */
export const payInvoice = (
    patch: Partial<IssuedInvoice> = {},
): IssuedInvoice => ({
    id: INVOICE_ID,
    portalId: 1,
    domain: DOMAIN,
    dealId: 105819,
    variantSmartId: null,
    userId: 447,
    managerUserId: null,
    providerRqId: 15,
    providerName: 'ООО «Апрель»',
    providerInn: INN_APRIL,
    number: '112-551',
    issuedAt: new Date('2026-12-16T00:00:00Z'),
    clientInn: null,
    clientName: 'Иванов Иван',
    clientType: 'fiz',
    sum: 45000,
    setKind: INVOICE_SET_KIND.general,
    setIndex: 0,
    complectCode: 'office',
    complectTitle: 'Офис',
    contractType: 'paid',
    supplyTitle: 'Интернет 3 ОД',
    rows: [{ name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 }],
    fileUrl: null,
    diskFileId: null,
    status: INVOICE_STATUS.issued,
    paidAt: null,
    paidSum: null,
    cancelledAt: null,
    cancelledByUserId: null,
    fingerprint: 'f'.repeat(64),
    version: 1,
    supersededAt: null,
    snapshot: null,
    ...patch,
});
