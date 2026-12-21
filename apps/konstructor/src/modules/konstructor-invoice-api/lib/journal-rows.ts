import type {
    InvoiceSetKind,
    IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import type { IPreparedDocument } from '@app/konstructor/offer-word/interface/document.interface';
import type { KonstructorInvoiceGeneratedItemDto } from '../dto/invoice-generate.dto';

/** Строка журнала для счёта: по номеру и набору, из которого собран счёт. */
export const findJournalRow = (
    rows: readonly IssuedInvoice[],
    meta: NonNullable<IPreparedDocument['invoice']>,
): IssuedInvoice | null =>
    rows.find(
        row =>
            row.number === meta.number &&
            row.setKind === meta.setKind &&
            (row.setIndex ?? 0) === meta.setIndex,
    ) ?? null;

/** Что нужно знать о счёте при сборке ответа. */
export interface GeneratedInvoiceSource {
    readonly document: IPreparedDocument;
    /** Ссылка на файл в Битриксе; null — файл остался на нашем сервере. */
    readonly bitrixLink: string | null;
    /** Номер запроса: запасной, когда у счёта нет метки. */
    readonly fallbackNumber: string;
}

/** Счета и строки журнала в элементы ответа ручки. */
export const toGeneratedItems = (
    sources: readonly GeneratedInvoiceSource[],
    rows: readonly IssuedInvoice[],
): KonstructorInvoiceGeneratedItemDto[] =>
    sources.map(({ document, bitrixLink, fallbackNumber }) => {
        const meta = document.invoice;
        const row = meta ? findJournalRow(rows, meta) : null;
        const setKind: InvoiceSetKind = meta?.setKind ?? 'general';
        return {
            id: row?.id ?? null,
            number: meta?.number ?? fallbackNumber,
            setKind,
            setIndex: meta?.setIndex ?? 0,
            name: document.name,
            link: document.link,
            bitrixLink,
            sum: meta?.sum ?? 0,
        };
    });
