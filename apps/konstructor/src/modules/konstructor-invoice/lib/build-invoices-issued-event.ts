import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { ProductRowSetDto } from '@app/konstructor/document-generate/dto/product-row-set/product-row-set.dto';
import { collectSetRows } from '@app/konstructor/offer-word/lib/collect-set-rows.util';
import { PreparedInvoiceMeta } from '@app/konstructor/offer-word/interface/document.interface';
import { InvoiceRow } from '../type/konstructor-invoice.type';
import {
    InvoicesIssuedEvent,
    IssuedInvoiceDraft,
} from '../events/invoice-issued.event';

/**
 * Что генерация знает о документе. Узкий тип: подходят и Word-запрос, и
 * PDF-запрос, журналу нужны только эти поля.
 */
export interface InvoicesIssuedSource {
    readonly domain: string;
    readonly dealId: string | number;
    readonly userId?: number | null;
    readonly providerId: number;
    readonly recipient?: {
        inn?: string | null;
        companyName?: string | null;
    } | null;
    readonly contractType?: string | null;
    readonly supply?: { name?: string | null } | null;
    readonly sets: {
        readonly general?: readonly ProductRowSetDto[] | null;
        readonly alternative?: readonly ProductRowSetDto[] | null;
    };
    /** Участники КП: счета идут по открытому варианту, он участник один. */
    readonly variants?: ReadonlyArray<{
        variantSmartId?: number | string | null;
    }> | null;
}

/** Собранный счёт и ссылка на его файл в сделке. */
export interface IssuedInvoiceFile {
    readonly meta: PreparedInvoiceMeta;
    readonly fileUrl: string | null;
}

const positiveInt = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const trimmedOrNull = (value: string | null | undefined): string | null => {
    const trimmed = (value ?? '').trim();
    return trimmed ? trimmed : null;
};

const toInvoiceRow = (row: ProductRowDto): InvoiceRow => ({
    name: row.name,
    quantity: row.price?.quantity ?? 0,
    sum: row.price?.sum ?? 0,
});

/**
 * КП делается по одному варианту: участник один — он и есть вариант счетов.
 * Участников нет или их несколько — вариант неизвестен.
 */
const variantOf = (source: InvoicesIssuedSource): number | null => {
    const variants = source.variants ?? [];
    return variants.length === 1
        ? positiveInt(variants[0]?.variantSmartId)
        : null;
};

const draftOf = (
    source: InvoicesIssuedSource,
    file: IssuedInvoiceFile,
): IssuedInvoiceDraft | null => {
    const { meta } = file;
    const set = source.sets[meta.setKind]?.[meta.setIndex];
    if (!set) {
        return null;
    }
    const setRows = collectSetRows(set.rows);
    const rows = setRows.map(toInvoiceRow);
    // итог счёта — строка «итого» набора, как в самом счёте
    const total = set.total?.[0]?.price?.sum;
    const sum =
        typeof total === 'number'
            ? total
            : rows.reduce((acc, row) => acc + row.sum, 0);
    // главная строка набора — комплект, как он назван в счёте
    const main = setRows[0];

    return {
        number: meta.number,
        setKind: meta.setKind,
        setIndex: meta.setIndex,
        sum,
        rows,
        complectCode: trimmedOrNull(main?.complect?.type),
        complectTitle: trimmedOrNull(main?.name),
        contractType: trimmedOrNull(source.contractType),
        supplyTitle: trimmedOrNull(source.supply?.name),
        clientInn: trimmedOrNull(source.recipient?.inn),
        clientName: trimmedOrNull(source.recipient?.companyName),
        fileUrl: file.fileUrl,
    };
};

/**
 * Событие «счета выданы» из запроса генерации и собранных счетов. Счёт без
 * номера или без своего набора в запросе пропускается: оплата опознаёт счёт
 * по номеру, а без набора не знаем, что в нём. Нечего записать или сделка
 * не задана — null.
 */
export const buildInvoicesIssuedEvent = (
    source: InvoicesIssuedSource,
    files: readonly IssuedInvoiceFile[],
    issuedAt: Date = new Date(),
): InvoicesIssuedEvent | null => {
    const dealId = positiveInt(source.dealId);
    if (!dealId) {
        return null;
    }
    const invoices = files
        .filter(file => file.meta.number.trim())
        .map(file => draftOf(source, file))
        .filter((draft): draft is IssuedInvoiceDraft => draft !== null);
    if (!invoices.length) {
        return null;
    }
    return {
        domain: source.domain,
        dealId,
        userId: positiveInt(source.userId),
        providerId: source.providerId,
        variantSmartId: variantOf(source),
        issuedAt,
        invoices,
    };
};
