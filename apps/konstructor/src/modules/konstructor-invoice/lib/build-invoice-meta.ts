import { collectSetRows } from '@app/konstructor/offer-word/lib/collect-set-rows.util';
import { PreparedInvoiceMeta } from '@app/konstructor/offer-word/interface/document.interface';
import { ProductRowSetDto } from '@app/konstructor/document-generate/dto/product-row-set/product-row-set.dto';

/** Что собранный счёт знает о себе: запрос, из которого он построен. */
export interface InvoiceMetaSource {
    readonly recipient?: {
        inn?: string | null;
        companyName?: string | null;
    } | null;
    readonly contractType?: string | null;
    readonly clientType?: string | null;
    readonly supply?: { name?: string | null } | null;
    readonly sets: {
        readonly general?: readonly ProductRowSetDto[] | null;
        readonly alternative?: readonly ProductRowSetDto[] | null;
    };
}

const trimmedOrNull = (value: string | null | undefined): string | null => {
    const trimmed = (value ?? '').trim();
    return trimmed ? trimmed : null;
};

/**
 * Метка счёта из запроса, по которому он собран, и набора (`setKind`,
 * `setIndex`). Набора в запросе нет — null: нечего записать в журнал.
 */
export const buildInvoiceMeta = (
    source: InvoiceMetaSource,
    number: string,
    setKind: PreparedInvoiceMeta['setKind'],
    setIndex: number,
): PreparedInvoiceMeta | null => {
    const set = source.sets[setKind]?.[setIndex];
    if (!set) {
        return null;
    }
    const setRows = collectSetRows(set.rows);
    const rows = setRows.map(row => ({
        name: row.name,
        quantity: row.price?.quantity ?? 0,
        sum: row.price?.sum ?? 0,
    }));
    const total = set.total?.[0]?.price?.sum;
    // главная строка набора — комплект, как он назван в счёте
    const main = setRows[0];

    return {
        number,
        setKind,
        setIndex,
        sum:
            typeof total === 'number'
                ? total
                : rows.reduce((acc, row) => acc + row.sum, 0),
        rows,
        complectCode: trimmedOrNull(main?.complect?.type),
        complectTitle: trimmedOrNull(main?.name),
        contractType: trimmedOrNull(source.contractType),
        supplyTitle: trimmedOrNull(source.supply?.name),
        clientInn: trimmedOrNull(source.recipient?.inn),
        clientName: trimmedOrNull(source.recipient?.companyName),
        clientType: trimmedOrNull(source.clientType),
    };
};
