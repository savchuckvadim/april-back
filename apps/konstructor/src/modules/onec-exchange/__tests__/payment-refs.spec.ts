import { buildPaymentRefs } from '../lib/payment-refs';
import { samePaymentPayload } from '../lib/same-payment-payload';
import { paymentStatusOf } from '../services/onec-invoice-payment-publisher.service';
import type {
    InvoicePaymentChange,
    IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';

describe('buildPaymentRefs', () => {
    it('расшифровка 1С: номер, сумма и дата; строки одного счёта складываются', () => {
        expect(
            buildPaymentRefs({
                sum: 70000,
                purpose: 'Оплата по счёту № 999',
                invoices: [
                    {
                        number: '112-6813',
                        sum: 50000,
                        date: '2026-12-13T00:00:00',
                    },
                    { number: '112-6813', sum: 10000 },
                    { number: '112-7000', sum: 10000 },
                ],
            }),
        ).toEqual([
            {
                number: '112-6813',
                sum: 60000,
                date: '2026-12-13',
                source: 'invoices',
            },
            { number: '112-7000', sum: 10000, date: null, source: 'invoices' },
        ]);
    });

    it('без расшифровки — номер из назначения; один номер получает всю сумму', () => {
        expect(
            buildPaymentRefs({
                sum: 50432,
                purpose: 'Оплата по счёту № 112-6813.',
                invoices: [],
            }),
        ).toEqual([
            { number: '112-6813', sum: 50432, date: null, source: 'purpose' },
        ]);
        expect(
            buildPaymentRefs({
                sum: 50432,
                purpose: 'по счетам № 1, № 2',
                invoices: [],
            }).map(ref => ref.sum),
        ).toEqual([null, null]);
    });
});

describe('samePaymentPayload', () => {
    const payload = {
        paymentId: 'guid-A',
        status: 'paid' as const,
        number: '245',
        date: '2026-12-13',
        inn: '7708450296',
        sum: 50432,
        invoices: [
            { number: '2', sum: 1 },
            { number: '1', sum: 2 },
        ],
    };

    it('тот же платёж, порядок строк расшифровки не важен', () => {
        expect(
            samePaymentPayload(
                { ...payload, invoices: [...payload.invoices].reverse() },
                payload,
            ),
        ).toBe(true);
    });

    it('исправили сумму или расшифровку — тело другое', () => {
        expect(samePaymentPayload(payload, { ...payload, sum: 39292 })).toBe(
            false,
        );
        expect(
            samePaymentPayload(payload, {
                ...payload,
                invoices: [{ number: '3', sum: 3 }],
            }),
        ).toBe(false);
    });
});

describe('paymentStatusOf', () => {
    const state = (status: IssuedInvoice['status'], paidSum: number | null) =>
        ({ status, paidSum }) as IssuedInvoice;
    const change = (
        before: IssuedInvoice,
        after: IssuedInvoice,
    ): InvoicePaymentChange => ({ before, after, allocated: 0, released: 0 });

    it('оплачен, оплачен частично, снят; ничего не поменялось — события нет', () => {
        expect(
            paymentStatusOf(
                change(state('issued', null), state('paid', 50432)),
            ),
        ).toBe('paid');
        expect(
            paymentStatusOf(
                change(state('issued', null), state('partial', 20000)),
            ),
        ).toBe('partial');
        expect(
            paymentStatusOf(
                change(state('paid', 50432), state('issued', null)),
            ),
        ).toBe('cancelled');
        expect(
            paymentStatusOf(
                change(state('paid', 50432), state('partial', 30432)),
            ),
        ).toBe('partial');
        expect(
            paymentStatusOf(change(state('paid', 50432), state('paid', 50432))),
        ).toBeNull();
    });
});
