import {
    cancelDenial,
    describeActionDenial,
    removeDenial,
    resolveInvoiceActions,
    restoreDenial,
} from '../lib/invoice-actions';
import {
    INVOICE_ACTION_DENIAL,
    INVOICE_STATUS,
    InvoiceStatus,
} from '../type/konstructor-invoice.type';

const withStatus = (status: InvoiceStatus) => ({ status });

describe('правила действий над счётом', () => {
    describe('аннулирование', () => {
        it('выданный счёт без долей можно аннулировать', () => {
            expect(
                cancelDenial(withStatus(INVOICE_STATUS.issued), false),
            ).toBeNull();
        });

        it.each([INVOICE_STATUS.paid, INVOICE_STATUS.partial])(
            'статус %s: отказ из-за оплаты',
            status => {
                expect(cancelDenial(withStatus(status), false)).toBe(
                    INVOICE_ACTION_DENIAL.hasPayments,
                );
            },
        );

        it('активные доли платежей: отказ, даже если статус «выдан»', () => {
            expect(cancelDenial(withStatus(INVOICE_STATUS.issued), true)).toBe(
                INVOICE_ACTION_DENIAL.hasPayments,
            );
        });

        it('уже аннулированный: отказ', () => {
            expect(
                cancelDenial(withStatus(INVOICE_STATUS.cancelled), false),
            ).toBe(INVOICE_ACTION_DENIAL.alreadyCancelled);
        });
    });

    describe('возврат', () => {
        it('только аннулированный', () => {
            expect(
                restoreDenial(withStatus(INVOICE_STATUS.cancelled)),
            ).toBeNull();
            expect(restoreDenial(withStatus(INVOICE_STATUS.issued))).toBe(
                INVOICE_ACTION_DENIAL.notCancelled,
            );
        });
    });

    describe('удаление', () => {
        it('аннулированный без долей', () => {
            expect(
                removeDenial(withStatus(INVOICE_STATUS.cancelled), false),
            ).toBeNull();
        });

        it('не аннулированный или с долями: отказ', () => {
            expect(removeDenial(withStatus(INVOICE_STATUS.issued), false)).toBe(
                INVOICE_ACTION_DENIAL.notCancelled,
            );
            expect(
                removeDenial(withStatus(INVOICE_STATUS.cancelled), true),
            ).toBe(INVOICE_ACTION_DENIAL.hasHistory);
        });
    });

    it('флаги действий одним набором', () => {
        expect(
            resolveInvoiceActions(
                withStatus(INVOICE_STATUS.issued),
                false,
                false,
            ),
        ).toEqual({ canCancel: true, canRestore: false, canRemove: false });
        expect(
            resolveInvoiceActions(
                withStatus(INVOICE_STATUS.cancelled),
                false,
                false,
            ),
        ).toEqual({ canCancel: false, canRestore: true, canRemove: true });
        // аннулирован, но по счёту есть снятые доли: только история
        expect(
            resolveInvoiceActions(
                withStatus(INVOICE_STATUS.cancelled),
                false,
                true,
            ),
        ).toEqual({ canCancel: false, canRestore: true, canRemove: false });
        expect(
            resolveInvoiceActions(withStatus(INVOICE_STATUS.paid), true, true),
        ).toEqual({ canCancel: false, canRestore: false, canRemove: false });
    });

    it('текст отказа удаления: счёт можно только аннулировать', () => {
        expect(
            describeActionDenial(INVOICE_ACTION_DENIAL.hasHistory, '112-551'),
        ).toContain('только аннулировать');
    });

    it('тексты отказов называют номер счёта', () => {
        expect(
            describeActionDenial(INVOICE_ACTION_DENIAL.hasPayments, '112-551'),
        ).toContain('112-551');
        expect(describeActionDenial(INVOICE_ACTION_DENIAL.notFound, '')).toBe(
            'Счёт не найден',
        );
    });
});
