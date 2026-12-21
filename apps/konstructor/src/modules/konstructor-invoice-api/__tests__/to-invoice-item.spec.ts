import type { IssuedInvoice } from '@app/konstructor/modules/konstructor-invoice';
import { toInvoiceItem } from '../lib/to-invoice-item';

const invoice = {
    id: 'inv-1',
    number: '120',
    version: 1,
    supersededAt: null,
    issuedAt: new Date('2026-12-21T09:00:00Z'),
    dealId: 37898,
    variantSmartId: null,
    setKind: 'general',
    setIndex: 0,
    complectTitle: null,
    supplyTitle: null,
    contractType: null,
    clientType: 'fiz',
    clientInn: null,
    clientName: null,
    providerName: null,
    providerInn: null,
    sum: 45000,
    rows: [],
    fileUrl: null,
    status: 'cancelled',
    paidAt: null,
    paidSum: null,
    cancelledAt: new Date('2026-12-21T10:00:00Z'),
} as unknown as IssuedInvoice;

const flags = { canCancel: false, canRestore: true, canRemove: true };

describe('toInvoiceItem', () => {
    it('без ссылки на оплату удаление разрешено по правилам журнала', () => {
        expect(toInvoiceItem(invoice, flags).canRemove).toBe(true);
    });

    it('с выданной ссылкой на оплату удалить нельзя: ссылка ещё принимает деньги', () => {
        const item = toInvoiceItem(invoice, flags, {
            payLink: {
                payUrl: 'https://pay/x',
                qrUrl: null,
                status: 'pending',
                email: 'a@b.ru',
                amount: 45000,
                createdAt: '2026-12-21T09:00:00.000Z',
                stale: true,
            },
            payLinkAvailable: false,
        } as unknown as Parameters<typeof toInvoiceItem>[2]);
        expect(item.canRemove).toBe(false);
    });
});
