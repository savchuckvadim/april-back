import {
    InvoiceRow,
    InvoiceSetKind,
    InvoiceSnapshot,
} from '../type/konstructor-invoice.type';

/**
 * Событие приложения «счета выданы»: генерация КП (Word или PDF) собрала и
 * сохранила счета в сделку. Ходит внутри процесса конструктора
 * (`EventEmitter2`): генерация ничего не знает о журнале, журнал слушает
 * событие и пишет строки. Между приложениями монорепы такие события не ходят,
 * для этого есть очереди.
 */
export const KONSTRUCTOR_INVOICES_ISSUED = 'konstructor.invoices.issued';

/** Один счёт события: то, что напечатано в документе. */
export interface IssuedInvoiceDraft {
    readonly number: string;
    /**
     * Вариант комплекта этого счёта (из метки счёта). Не задан — журнал берёт
     * вариант события.
     */
    readonly variantSmartId?: number | null;
    readonly setKind: InvoiceSetKind;
    readonly setIndex: number;
    readonly sum: number;
    readonly rows: readonly InvoiceRow[];
    readonly complectCode: string | null;
    readonly complectTitle: string | null;
    readonly contractType: string | null;
    readonly supplyTitle: string | null;
    readonly clientInn: string | null;
    readonly clientName: string | null;
    readonly clientType: string | null;
    /** Ссылка на файл в сделке (Диск Битрикса), без неё — на наш сервер. */
    readonly fileUrl: string | null;
    /** Id файла на Диске Битрикса; null — Диск id не вернул. */
    readonly diskFileId?: number | null;
    /** Замороженный состав счёта. */
    readonly snapshot?: InvoiceSnapshot | null;
}

/**
 * Все счета одной генерации. Портал и реквизиты поставщика слушатель
 * находит сам по `providerId` (`agents.id`): у агента есть и портал, и
 * реквизиты.
 */
export interface InvoicesIssuedEvent {
    readonly domain: string;
    readonly dealId: number;
    /** Кто выставил счёт (нажал «Выставить» или «Сформировать КП»). */
    readonly userId: number | null;
    /**
     * Менеджер, чьё имя напечатано в счёте: ответственный сделки. Его
     * присылает фронт (`managerUserId`); не прислал — null, и менеджером
     * счёта считается `userId`, как раньше.
     */
    readonly managerUserId?: number | null;
    /** Поставщик документа (`agents.id`). */
    readonly providerId: number;
    /** Вариант комплекта, по которому выставлены счета; null — не известен. */
    readonly variantSmartId: number | null;
    readonly issuedAt: Date;
    readonly invoices: readonly IssuedInvoiceDraft[];
}
