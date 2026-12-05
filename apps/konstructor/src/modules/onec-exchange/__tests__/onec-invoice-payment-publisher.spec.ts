import 'reflect-metadata';
import type { IssuedInvoice } from '@app/konstructor/modules/konstructor-invoice';
import { dealPaidTotal } from '../services/onec-invoice-payment-publisher.service';

const paid = (paidSum: number, day: string): IssuedInvoice =>
    ({
        paidSum,
        paidAt: new Date(`${day}T00:00:00Z`),
    }) as unknown as IssuedInvoice;

describe('dealPaidTotal', () => {
    it('сумма всех оплаченных счетов сделки и дата последней оплаты', () => {
        expect(
            dealPaidTotal(
                [paid(30000, '2026-12-01'), paid(45000, '2026-12-05')],
                new Date('2026-12-06T00:00:00Z'),
            ),
        ).toEqual({ sum: 75000, date: '2026-12-05' });
    });

    it('оплаченных не осталось — пометки в сделке не будет', () => {
        expect(dealPaidTotal([], new Date('2026-12-06T00:00:00Z'))).toBeNull();
    });
});
