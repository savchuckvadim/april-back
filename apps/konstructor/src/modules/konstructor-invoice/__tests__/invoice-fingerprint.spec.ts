import {
    fingerprintInvoice,
    InvoiceFingerprintSource,
} from '../lib/invoice-fingerprint';
import {
    resolveInvoicePaidStatus,
    roundMoney,
    sameMoney,
} from '../lib/invoice-paid-status';

const source = (
    patch: Partial<InvoiceFingerprintSource> = {},
): InvoiceFingerprintSource => ({
    setKind: 'general',
    sum: 50432,
    rows: [{ name: 'Гарант-Офис', quantity: 4, sum: 50432 }],
    complectCode: 'prof',
    supplyTitle: 'Интернет 2 ОД',
    contractType: 'service',
    clientInn: '7708450296',
    clientType: 'org_state',
    ...patch,
});

describe('fingerprintInvoice', () => {
    it('тот же состав — тот же отпечаток; регистр и пробелы по краям не важны', () => {
        expect(fingerprintInvoice(source())).toBe(
            fingerprintInvoice(
                source({
                    supplyTitle: ' интернет 2 од ',
                    rows: [{ name: 'ГАРАНТ-ОФИС', quantity: 4, sum: 50432.0 }],
                }),
            ),
        );
    });

    it('другой комплект, сумма, количество, ИНН или порядок строк — другой отпечаток', () => {
        const base = fingerprintInvoice(source());
        expect(fingerprintInvoice(source({ sum: 39292 }))).not.toBe(base);
        expect(
            fingerprintInvoice(
                source({
                    rows: [
                        { name: 'Гарант-Бухгалтер', quantity: 4, sum: 50432 },
                    ],
                }),
            ),
        ).not.toBe(base);
        expect(
            fingerprintInvoice(
                source({
                    rows: [{ name: 'Гарант-Офис', quantity: 6, sum: 50432 }],
                }),
            ),
        ).not.toBe(base);
        expect(
            fingerprintInvoice(source({ clientInn: '1111111111' })),
        ).not.toBe(base);

        const two = [
            { name: 'A', quantity: 1, sum: 1 },
            { name: 'B', quantity: 1, sum: 2 },
        ];
        expect(fingerprintInvoice(source({ rows: two }))).not.toBe(
            fingerprintInvoice(source({ rows: [...two].reverse() })),
        );
    });
});

describe('статус оплаты счёта', () => {
    it('копейка — допуск: оплачен, частично, без оплаты', () => {
        expect(resolveInvoicePaidStatus('issued', 50432, 50431.99)).toBe(
            'paid',
        );
        expect(resolveInvoicePaidStatus('issued', 50432, 20000)).toBe(
            'partial',
        );
        expect(resolveInvoicePaidStatus('paid', 50432, 0)).toBe('issued');
        expect(resolveInvoicePaidStatus('cancelled', 50432, 0)).toBe(
            'cancelled',
        );
    });

    it('суммы округляются до копеек и сравниваются с допуском', () => {
        expect(roundMoney(0.1 + 0.2)).toBe(0.3);
        expect(sameMoney(100, 100.01)).toBe(true);
        expect(sameMoney(100, 100.02)).toBe(false);
    });
});
