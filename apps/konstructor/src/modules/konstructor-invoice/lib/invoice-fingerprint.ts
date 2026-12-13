import { createHash } from 'crypto';
import { InvoiceRow, InvoiceSetKind } from '../type/konstructor-invoice.type';

/**
 * Поля, по которым счёт отличается от другого счёта с тем же номером. Их
 * несут и метка собранного счёта (`PreparedInvoiceMeta`), и строка журнала
 * (`IssuedInvoice`): отпечаток старой строки без колонки считается по её
 * полям так же, как отпечаток нового счёта.
 */
export interface InvoiceFingerprintSource {
    readonly setKind: InvoiceSetKind;
    readonly sum: number;
    readonly rows: readonly InvoiceRow[];
    readonly complectCode: string | null;
    readonly supplyTitle: string | null;
    readonly contractType: string | null;
    readonly clientInn: string | null;
    readonly clientType: string | null;
}

const money = (value: number): string =>
    (Number.isFinite(value) ? value : 0).toFixed(2);

const text = (value: string | null | undefined): string =>
    (value ?? '').trim().toLowerCase();

/**
 * Отпечаток состава счёта: sha256 канонической строки. Номер и реквизиты в
 * отпечаток не входят, они уже в ключе журнала (`реквизиты + номер +
 * отпечаток`). Строки берутся в порядке набора: перестановка строк — другой
 * документ. Регистр и пробелы по краям не различаются, суммы — до копеек.
 */
export const fingerprintInvoice = (
    source: InvoiceFingerprintSource,
): string => {
    const canonical = JSON.stringify([
        source.setKind,
        money(source.sum),
        text(source.complectCode),
        text(source.supplyTitle),
        text(source.contractType),
        text(source.clientInn),
        text(source.clientType),
        source.rows.map(row => [
            text(row.name),
            Number.isFinite(row.quantity) ? row.quantity : 0,
            money(row.sum),
        ]),
    ]);
    return createHash('sha256').update(canonical).digest('hex');
};

/** Отпечаток строки журнала: сохранённый или посчитанный по её полям. */
export const fingerprintOf = (
    invoice: InvoiceFingerprintSource & { readonly fingerprint: string | null },
): string => invoice.fingerprint ?? fingerprintInvoice(invoice);
