import type { IssuedInvoice } from '@app/konstructor/modules/konstructor-invoice';
import { toOnecInvoiceDto } from '../lib/to-onec-invoice-dto';

const invoice = (patch: Partial<IssuedInvoice> = {}): IssuedInvoice => ({
    id: 'inv-1',
    portalId: 1,
    domain: 'gsr.bitrix24.ru',
    dealId: 220625,
    variantSmartId: 512,
    providerRqId: 15,
    providerName: 'ООО фирма «Апрель»',
    providerInn: '2626006843',
    number: '112-551',
    issuedAt: new Date('2026-12-05T00:00:00Z'),
    clientInn: '7707083893',
    clientName: 'ООО «Ромашка»',
    clientType: 'org',
    sum: 45000,
    setKind: 'general',
    setIndex: null,
    complectCode: 'office',
    complectTitle: 'ГАРАНТ-Офис',
    contractType: 'internet',
    supplyTitle: 'Интернет 3 ОД',
    rows: [{ name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 }],
    fileUrl: 'https://gsr.bitrix24.ru/disk/1',
    status: 'issued',
    paidAt: null,
    paidSum: null,
    userId: null,
    managerUserId: null,
    fingerprint: null,
    version: 1,
    supersededAt: null,

    diskFileId: null,

    cancelledAt: null,

    cancelledByUserId: null,
    snapshot: null,
    ...patch,
});

describe('toOnecInvoiceDto', () => {
    it('даты строками, служебные поля не уходят', () => {
        const dto = toOnecInvoiceDto(invoice());

        expect(dto.issuedAt).toBe('2026-12-05');
        expect(dto.paidAt).toBeNull();
        expect(dto).not.toHaveProperty('portalId');
        expect(dto).not.toHaveProperty('domain');
    });

    it('оплаченный счёт несёт дату и сумму оплаты', () => {
        const dto = toOnecInvoiceDto(
            invoice({
                status: 'paid',
                paidAt: new Date('2026-12-06T00:00:00Z'),
                paidSum: 45000,
            }),
        );

        expect(dto).toMatchObject({
            status: 'paid',
            paidAt: '2026-12-06',
            paidSum: 45000,
        });
    });
});
