/**
 * Раскладка оплаты наткнулась на аннулированный счёт: менеджер аннулировал его
 * между выбором счёта и записью доли. Транзакция раскладки откатывается целиком,
 * оплата уходит в спорные (разбор в админке), доли аннулированному счёту не
 * пишутся.
 */
export class InvoiceCancelledError extends Error {
    constructor(readonly invoiceIds: readonly string[]) {
        super(
            `Счета аннулированы, оплату на них положить нельзя: ${invoiceIds.join(', ')}`,
        );
        this.name = 'InvoiceCancelledError';
    }
}
