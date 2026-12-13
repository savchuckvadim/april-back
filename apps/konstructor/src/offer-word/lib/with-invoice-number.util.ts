/**
 * Запрос с другим номером счёта: сторож номеров заменил номер, занятый
 * счётом с другим составом. Блок счёта у вариантов берётся из корня запроса,
 * поэтому номер меняется в одном месте.
 */
export const withInvoiceNumber = <
    T extends { invoice?: { invoiceNumber?: string } | null },
>(
    dto: T,
    invoiceNumber: string,
): T =>
    dto.invoice ? { ...dto, invoice: { ...dto.invoice, invoiceNumber } } : dto;
