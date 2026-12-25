import { normalizeInvoiceNumber } from '@app/konstructor/modules/konstructor-invoice/lib/normalize-invoice-number';
import type { IssuedNumberMatch } from '@app/konstructor/modules/konstructor-invoice/type/konstructor-invoice.type';
import { buildPaymentRefs } from '../lib/payment-refs';
import { samePaymentPayload } from '../lib/same-payment-payload';
import { paymentStatusOf } from '../services/onec-invoice-payment-publisher.service';
import type {
    InvoicePaymentChange,
    IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';

/** Выданные счета журнала, как их находит сверка (`matchIssuedNumbers`). */
const issuedOf = (...numbers: string[]): IssuedNumberMatch[] =>
    numbers.map(number => ({
        key: normalizeInvoiceNumber(number),
        number,
        providerInn: null,
    }));

describe('buildPaymentRefs', () => {
    it('расшифровка 1С: номер, сумма и дата; строки одного счёта складываются', () => {
        expect(
            buildPaymentRefs(
                {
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
                },
                issuedOf('112-6813', '112-7000', '999'),
            ),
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

    it('в расшифровке есть выданный счёт: берутся все её строки, номер — как в журнале', () => {
        expect(
            buildPaymentRefs(
                {
                    sum: 300,
                    purpose: null,
                    invoices: [
                        { number: 'ст-15', sum: 100 },
                        { number: 'БП00-000123', sum: 200 },
                    ],
                },
                issuedOf('СТ-15'),
            ),
        ).toEqual([
            { number: 'СТ-15', sum: 100, date: null, source: 'invoices' },
            {
                number: 'БП00-000123',
                sum: 200,
                date: null,
                source: 'invoices',
            },
        ]);
    });

    it('в расшифровке только номера 1С, наших нет: номер из назначения', () => {
        expect(
            buildPaymentRefs(
                {
                    sum: 50432,
                    purpose: 'Оплата по счёту № Г1-15 от 01.12.2026',
                    invoices: [{ number: 'БП00-000123', sum: 50432 }],
                },
                issuedOf('Г1-15'),
            ),
        ).toEqual([
            { number: 'Г1-15', sum: 50432, date: null, source: 'purpose' },
        ]);
    });

    it('без расшифровки — номер из назначения; один номер получает всю сумму', () => {
        expect(
            buildPaymentRefs(
                {
                    sum: 50432,
                    purpose: 'Оплата по счёту № 112-6813.',
                    invoices: [],
                },
                issuedOf('112-6813'),
            ),
        ).toEqual([
            { number: '112-6813', sum: 50432, date: null, source: 'purpose' },
        ]);
        expect(
            buildPaymentRefs(
                {
                    sum: 50432,
                    purpose: 'по счетам № 1, № 2',
                    invoices: [],
                },
                issuedOf('1', '2'),
            ).map(ref => ref.sum),
        ).toEqual([null, null]);
    });

    it('номер не из журнала не ссылка: пусто, дальше ИНН и сумма', () => {
        expect(
            buildPaymentRefs(
                {
                    sum: 50432,
                    purpose: 'Оплата по счёту № 999-1 за услуги',
                    invoices: [],
                },
                issuedOf('112-6813'),
            ),
        ).toEqual([]);
    });

    it('номер за «№» важнее прочих токенов; прочие — когда за признаками наших нет', () => {
        const issued = issuedOf('312-8918', 'Г1-15');

        expect(
            buildPaymentRefs(
                {
                    sum: 100,
                    purpose: 'Г1-15 оплата по счету № 312-8918',
                    invoices: [],
                },
                issued,
            ).map(ref => ref.number),
        ).toEqual(['312-8918']);
        expect(
            buildPaymentRefs(
                {
                    sum: 100,
                    purpose: 'Г1-15 оплата по счету № 777-1',
                    invoices: [],
                },
                issued,
            ),
        ).toEqual([
            { number: 'Г1-15', sum: 100, date: null, source: 'purpose' },
        ]);
    });

    it('номер другого документа — только если выше ничего не нашлось', () => {
        const purpose = 'Оплата по договору № Г3-15 по счету № 312-8918';

        expect(
            buildPaymentRefs(
                { sum: 100, purpose, invoices: [] },
                issuedOf('Г3-15', '312-8918'),
            ).map(ref => ref.number),
        ).toEqual(['312-8918']);
        expect(
            buildPaymentRefs(
                { sum: 100, purpose, invoices: [] },
                issuedOf('Г3-15'),
            ).map(ref => ref.number),
        ).toEqual(['Г3-15']);
    });

    it('сначала счета организации-получателя, весь портал — запасной уровень', () => {
        const issued: IssuedNumberMatch[] = [
            { key: '312-8918', number: '312-8918', providerInn: '7700000000' },
            { key: 'Г1-15', number: 'Г1-15', providerInn: '2629006843' },
        ];
        const record = {
            sum: 100,
            purpose: 'Г1-15 оплата по счету № 312-8918',
            invoices: [],
        };

        // у нашей организации только Г1-15: он важнее «№ 312-8918» другой организации
        expect(
            buildPaymentRefs({ ...record, orgInn: '2629006843' }, issued).map(
                ref => ref.number,
            ),
        ).toEqual(['Г1-15']);
        // у организации ничего: весь портал, номер за «№» первым
        expect(
            buildPaymentRefs({ ...record, orgInn: '5555555555' }, issued).map(
                ref => ref.number,
            ),
        ).toEqual(['312-8918']);
        expect(buildPaymentRefs(record, issued).map(ref => ref.number)).toEqual(
            ['312-8918'],
        );
    });

    it('латиница вместо кириллицы в назначении: номер — как записан в журнале', () => {
        expect(
            buildPaymentRefs(
                {
                    sum: 100,
                    purpose: 'по сч. CT-15',
                    invoices: [],
                },
                issuedOf('СТ-15'),
            ),
        ).toEqual([
            { number: 'СТ-15', sum: 100, date: null, source: 'purpose' },
        ]);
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
