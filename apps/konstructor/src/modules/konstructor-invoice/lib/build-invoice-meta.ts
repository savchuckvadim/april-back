import { collectSetRows } from '@app/konstructor/offer-word/lib/collect-set-rows.util';
import { PreparedInvoiceMeta } from '@app/konstructor/offer-word/interface/document.interface';
import { ProductRowSetDto } from '@app/konstructor/document-generate/dto/product-row-set/product-row-set.dto';
import { InvoiceSnapshot } from '../type/konstructor-invoice.type';
import { roundMoney } from './invoice-paid-status';

/** Что собранный счёт знает о себе: запрос, из которого он построен. */
export interface InvoiceMetaSource {
    readonly recipient?: {
        inn?: string | null;
        companyName?: string | null;
    } | null;
    readonly contractType?: string | null;
    readonly clientType?: string | null;
    /** Вариант комплекта, по которому строится счёт. */
    readonly variantSmartId?: number | null;
    readonly supply?: { name?: string | null } | null;
    /** Для снимка: менеджер, договор, срок оплаты, наполнение. */
    readonly manager?: unknown;
    readonly contract?: unknown;
    readonly invoice?: { invoiceDate?: string | null } | null;
    readonly complect?: unknown;
    readonly sets: {
        readonly general?: readonly ProductRowSetDto[] | null;
        readonly alternative?: readonly ProductRowSetDto[] | null;
    };
}

const trimmedOrNull = (value: string | null | undefined): string | null => {
    const trimmed = (value ?? '').trim();
    return trimmed ? trimmed : null;
};

const positiveIntOrNull = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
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
    // суммы в журнал — до копеек: сложение строк оставляет хвост плавающей точки
    const rows = setRows.map(row => ({
        name: row.name,
        quantity: row.price?.quantity ?? 0,
        sum: roundMoney(Number(row.price?.sum ?? 0)),
    }));
    const total = set.total?.[0]?.price?.sum;
    // главная строка набора — комплект, как он назван в счёте
    const main = setRows[0];
    const variantSmartId = positiveIntOrNull(source.variantSmartId);

    return {
        number,
        ...(variantSmartId ? { variantSmartId } : {}),
        setKind,
        setIndex,
        sum: roundMoney(
            typeof total === 'number'
                ? total
                : rows.reduce((acc, row) => acc + row.sum, 0),
        ),
        rows,
        complectCode: trimmedOrNull(main?.complect?.type),
        complectTitle: trimmedOrNull(main?.name),
        contractType: trimmedOrNull(source.contractType),
        supplyTitle: trimmedOrNull(source.supply?.name),
        clientInn: trimmedOrNull(source.recipient?.inn),
        clientName: trimmedOrNull(source.recipient?.companyName),
        clientType: trimmedOrNull(source.clientType),
        snapshot: buildInvoiceSnapshot(source, set),
    };
};

/**
 * Замороженный состав счёта: набор этого счёта и то, что запрос знает о
 * документе. Копия через JSON: снимок не держит ссылок на запрос и пишется в
 * json-колонку как есть.
 */
export const buildInvoiceSnapshot = (
    source: InvoiceMetaSource,
    set: ProductRowSetDto,
): InvoiceSnapshot =>
    JSON.parse(
        JSON.stringify({
            v: 1,
            set,
            recipient: source.recipient ?? null,
            manager: source.manager ?? null,
            clientType: trimmedOrNull(source.clientType),
            contractType: trimmedOrNull(source.contractType),
            contract: source.contract ?? null,
            supply: source.supply ?? null,
            invoiceDate: trimmedOrNull(source.invoice?.invoiceDate),
            complect: source.complect ?? null,
        }),
    ) as InvoiceSnapshot;
