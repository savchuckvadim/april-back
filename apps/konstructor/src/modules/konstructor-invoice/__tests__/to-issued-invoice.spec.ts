// маппер берёт конвертер из бареля @lib/shared, а он тянет декораторы class-validator
import 'reflect-metadata';
import { Prisma, KonstructorInvoice } from 'generated/prisma';
import { toIssuedInvoice } from '../lib/to-issued-invoice';
import { describeIssuedInvoice } from '../lib/describe-issued-invoice';
import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
} from '../type/konstructor-invoice.type';

const row = (patch: Partial<KonstructorInvoice> = {}): KonstructorInvoice =>
    ({
        id: 'c0ffee00-0000-4000-8000-000000000001',
        createdAt: new Date('2026-12-05T09:00:00Z'),
        updatedAt: new Date('2026-12-05T09:00:00Z'),
        portalId: BigInt(1),
        domain: 'gsr.bitrix24.ru',
        dealId: 220625,
        variantSmartId: null,
        userId: 1,
        managerUserId: null,
        providerRqId: BigInt(15),
        providerName: 'ООО фирма «Апрель»',
        providerInn: '2626006843',
        number: '112-551',
        issuedAt: new Date('2026-12-05T00:00:00Z'),
        clientInn: '7707083893',
        clientName: 'ООО «Ромашка»',
        clientType: 'org',
        sum: new Prisma.Decimal('45000.00'),
        setKind: INVOICE_SET_KIND.general,
        setIndex: null,
        complectCode: 'office',
        complectTitle: 'Офис',
        contractType: 'Интернет',
        supplyTitle: 'Интернет 3 ОД',
        rows: [{ name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 }],
        fileUrl: null,
        status: INVOICE_STATUS.issued,
        paidAt: null,
        paidSum: null,
        diskFileId: null,
        cancelledAt: null,
        cancelledByUserId: null,
        ...patch,
    }) as unknown as KonstructorInvoice;

describe('toIssuedInvoice', () => {
    it('id файла на Диске из bigint в число, пустой — null', () => {
        expect(
            toIssuedInvoice(row({ diskFileId: BigInt(77123) })).diskFileId,
        ).toBe(77123);
        expect(toIssuedInvoice(row()).diskFileId).toBeNull();
    });

    it('след аннулирования переносится как есть', () => {
        const at = new Date('2026-12-16T09:00:00Z');
        const invoice = toIssuedInvoice(
            row({ cancelledAt: at, cancelledByUserId: 447 }),
        );

        expect(invoice.cancelledAt).toBe(at);
        expect(invoice.cancelledByUserId).toBe(447);
    });

    it('менеджер счёта читается отдельно от того, кто выставил', () => {
        expect(toIssuedInvoice(row({ managerUserId: 501 }))).toMatchObject({
            userId: 1,
            managerUserId: 501,
        });
        expect(toIssuedInvoice(row()).managerUserId).toBeNull();
    });

    it('bigint и Decimal приводятся к обычным числам', () => {
        const invoice = toIssuedInvoice(row());

        expect(invoice.portalId).toBe(1);
        expect(invoice.providerRqId).toBe(15);
        expect(invoice.sum).toBe(45000);
        expect(invoice.paidSum).toBeNull();
    });

    it('сумма оплаты читается, когда счёт оплачен', () => {
        const invoice = toIssuedInvoice(
            row({
                status: INVOICE_STATUS.paid,
                paidAt: new Date('2026-12-06T10:00:00Z'),
                paidSum: new Prisma.Decimal('45000.00'),
            } as Partial<KonstructorInvoice>),
        );

        expect(invoice.status).toBe(INVOICE_STATUS.paid);
        expect(invoice.paidSum).toBe(45000);
    });

    it('строки счёта читаются, мусор в json отбрасывается', () => {
        const invoice = toIssuedInvoice(
            row({
                rows: [
                    { name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 },
                    { name: '   ', quantity: 1, sum: 10 },
                    'мусор',
                    null,
                ],
            } as unknown as Partial<KonstructorInvoice>),
        );

        expect(invoice.rows).toEqual([
            { name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 },
        ]);
    });

    it('старая строка с хвостом в сумме читается до копеек', () => {
        const invoice = toIssuedInvoice(
            row({
                rows: [
                    {
                        name: 'ГАРАНТ-Офис',
                        quantity: 1,
                        sum: 64814.399999999994,
                    },
                    { name: 'LT', quantity: 1, sum: '1.005' },
                ],
            } as unknown as Partial<KonstructorInvoice>),
        );

        expect(invoice.rows.map(entry => entry.sum)).toEqual([64814.4, 1.01]);
    });

    it('неизвестные значения статуса и набора берут безопасное умолчание', () => {
        const invoice = toIssuedInvoice(
            row({
                status: 'что-то новое',
                setKind: 'неизвестно',
            } as Partial<KonstructorInvoice>),
        );

        expect(invoice.status).toBe(INVOICE_STATUS.issued);
        expect(invoice.setKind).toBe(INVOICE_SET_KIND.general);
    });
});

describe('describeIssuedInvoice', () => {
    /** Intl разделяет разряды неразрывным пробелом: для сверки берём обычный. */
    const withPlainSpaces = (value: string): string =>
        value.replace(/\s/g, ' ');

    it('счёт одной строкой для ленты сделки', () => {
        expect(
            withPlainSpaces(describeIssuedInvoice(toIssuedInvoice(row()))),
        ).toBe('№ 112-551: Офис, Интернет 3 ОД, 45 000 ₽');
    });

    it('набор для сравнения назван отдельно', () => {
        const invoice = toIssuedInvoice(
            row({
                setKind: INVOICE_SET_KIND.alternative,
                setIndex: 1,
            } as Partial<KonstructorInvoice>),
        );

        expect(describeIssuedInvoice(invoice)).toContain(
            'набор для сравнения № 2',
        );
    });
});
