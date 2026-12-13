import {
    SalesInvoicePaymentJobData,
    SalesPaymentUnmatchedJobData,
} from '@lib/queue';
import {
    buildInvoicePaymentComment,
    buildPaymentUnmatchedComment,
} from '../lib/invoice-payment-texts';

const event = (
    patch: Partial<SalesInvoicePaymentJobData> = {},
): SalesInvoicePaymentJobData => ({
    eventId: 'op-1:inv-1:1',
    domain: 'april-garant.bitrix24.ru',
    dealId: 37898,
    status: 'paid',
    invoiceId: 'inv-1',
    invoiceNumber: '112-6813',
    invoiceDescription: '№ 112-6813: Гарант-Офис, Интернет 2 ОД, 50 432 ₽',
    paymentDate: '2026-12-13',
    paymentSum: 20000,
    dealPaid: { sum: 20000, date: '2026-12-13' },
    invoiceSum: 50432,
    invoicePaidSum: 20000,
    overpaid: 0,
    ...patch,
});

/** Intl печатает разряды неразрывным пробелом: сравниваем обычными. */
const plain = (text: string): string => text.replace(/\s/g, ' ');

describe('тексты оплаты в сделку', () => {
    it('частичная: оплачено, из скольких и остаток', () => {
        const text = plain(
            buildInvoicePaymentComment(event({ status: 'partial' })),
        );
        expect(text).toContain('Частично оплачен счёт № 112-6813');
        expect(text).toContain('остаток 30 432 ₽');
    });

    it('переплата: отдельной строкой', () => {
        const text = plain(
            buildInvoicePaymentComment(
                event({
                    paymentSum: 60000,
                    invoicePaidSum: 60000,
                    overpaid: 9568,
                }),
            ),
        );
        expect(text).toContain('Оплачен счёт № 112-6813');
        expect(text).toContain('Переплата по счёту: 9 568 ₽');
    });

    it('спорная оплата: что пришло, почему и какие версии подходят', () => {
        const unmatched: SalesPaymentUnmatchedJobData = {
            eventId: 'op-1:1',
            domain: 'april-garant.bitrix24.ru',
            dealId: 37898,
            operationId: 'op-1',
            paymentNumber: '245',
            paymentDate: '2026-12-13',
            paymentSum: 50432,
            payerInn: '7708450296',
            reason: '№ 112-6813: сумма 50432 совпала с 2 версиями',
            candidates: [
                {
                    invoiceId: 'v1',
                    number: '112-6813',
                    version: 1,
                    description: '№ 112-6813: Гарант-Офис, 50 432 ₽',
                    sum: 50432,
                    status: 'issued',
                },
                {
                    invoiceId: 'v2',
                    number: '112-6813',
                    version: 2,
                    description: '№ 112-6813: Гарант-Юрист, 50 432 ₽',
                    sum: 50432,
                    status: 'issued',
                },
            ],
        };
        const text = plain(buildPaymentUnmatchedComment(unmatched));
        expect(text).toContain('счёт однозначно определить нельзя');
        expect(text).toContain('поступление № 245 от 13.12.2026');
        expect(text).toContain('версия 2, не оплачен');
        expect(text).toContain('«Оплаты из 1С»');
    });
});
