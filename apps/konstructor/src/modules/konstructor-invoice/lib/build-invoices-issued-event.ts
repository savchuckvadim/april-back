import { PreparedInvoiceMeta } from '@app/konstructor/offer-word/interface/document.interface';
import {
    InvoicesIssuedEvent,
    IssuedInvoiceDraft,
} from '../events/invoice-issued.event';

/**
 * Что генерация знает о документе в целом. Состав каждого счёта несёт его
 * метка: у счетов по вариантам запрос свой, и по верхнему уровню запроса
 * состав не найти.
 */
export interface InvoicesIssuedSource {
    readonly domain: string;
    readonly dealId: string | number;
    readonly userId?: number | null;
    /**
     * Менеджер из подписи счёта (ответственный сделки), поле запроса
     * `managerUserId`. Число или строка цифр; иначе null.
     */
    readonly managerUserId?: number | string | null;
    readonly providerId: number;
    /** Участники КП: счета идут по открытому варианту, он участник один. */
    readonly variants?: ReadonlyArray<{
        variantSmartId?: number | string | null;
    }> | null;
}

/** Собранный счёт и ссылка на его файл в сделке. */
export interface IssuedInvoiceFile {
    readonly meta: PreparedInvoiceMeta;
    readonly fileUrl: string | null;
    /** Id файла счёта на Диске Битрикса; Диск его не вернул — null. */
    readonly diskFileId?: number | null;
}

const positiveInt = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

/**
 * Запасной вариант счетов: у счёта своего варианта в метке нет, а участник
 * КП один — он и есть вариант. Участников нет или их несколько — вариант
 * неизвестен. Вариант из метки счёта (`PreparedInvoiceMeta.variantSmartId`)
 * сильнее и записывается журналом первым.
 */
const variantOf = (source: InvoicesIssuedSource): number | null => {
    const variants = source.variants ?? [];
    return variants.length === 1
        ? positiveInt(variants[0]?.variantSmartId)
        : null;
};

const draftOf = (file: IssuedInvoiceFile): IssuedInvoiceDraft => ({
    ...file.meta,
    fileUrl: file.fileUrl,
    diskFileId: file.diskFileId ?? null,
});

/**
 * Событие «счета выданы» из запроса генерации и собранных счетов. Счёт без
 * номера пропускается: оплата опознаёт счёт по номеру. Нечего записать или
 * сделка не задана — null.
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
    const invoices = files.filter(file => file.meta.number.trim()).map(draftOf);
    if (!invoices.length) {
        return null;
    }
    return {
        domain: source.domain,
        dealId,
        userId: positiveInt(source.userId),
        managerUserId: positiveInt(source.managerUserId),
        providerId: source.providerId,
        variantSmartId: variantOf(source),
        issuedAt,
        invoices,
    };
};
