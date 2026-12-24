import type { InvoiceSnapshot } from '@app/konstructor/modules/konstructor-invoice/type/konstructor-invoice.type';
/** Что кладём на Диск Битрикса: КП и счёт — по умолчанию, договор — отдельно. */
export type DocumentLinkType = 'offer' | 'invoice' | 'contract';
type OfferDocumentType = 'offer' | 'invoice';

export interface IResultDocumentLink<
    T extends DocumentLinkType = OfferDocumentType,
> {
    link: string;
    name: string;
    type: T;
    /**
     * Имя на Диске Битрикса без расширения и без пробелов, например
     * «КП_Гарант-Юрист_Интернет_1_ОД». Из него же таймлайн собирает читаемый
     * текст ссылки. Нет поля — имя файла остаётся прежним, а текстом ссылки
     * служит `name`.
     */
    diskName?: string;
}

/**
 * Метка собранного счёта: что именно в нём напечатано. Составляется там, где
 * счёт собирается и известен его запрос (у счетов по вариантам запрос свой, с
 * подставленным вариантом), и по ней журнал выданных счетов пишет строку.
 */
export interface PreparedInvoiceMeta {
    number: string;
    /** 'general' — общий набор, 'alternative' — набор для сравнения. */
    setKind: 'general' | 'alternative';
    /** Индекс в `sets.general` или `sets.alternative` — по `setKind`. */
    setIndex: number;
    /** Итог счёта: строка «итого» набора, без неё сумма строк. */
    sum: number;
    /** Строки счёта: название, количество, сумма. */
    rows: Array<{ name: string; quantity: number; sum: number }>;
    complectCode: string | null;
    complectTitle: string | null;
    contractType: string | null;
    supplyTitle: string | null;
    clientInn: string | null;
    clientName: string | null;
    /** Тип клиента запроса (`ClientTypeEnum`). */
    clientType: string | null;
    /**
     * Элемент смарта «Варианты комплекта», по которому выставлен счёт. Есть,
     * когда счёт строится по одному варианту (в том числе при нескольких
     * участниках КП); счёт на объединённые варианты его не имеет.
     */
    variantSmartId?: number | null;
    /** Замороженный состав для журнала и детализации 1С. */
    snapshot?: InvoiceSnapshot | null;
}

export interface IPreparedDocument<
    T extends DocumentLinkType = OfferDocumentType,
> extends IResultDocumentLink<T> {
    absolutePath: string;
    /** Есть только у счетов: номер и набор (журнал выданных счетов). */
    invoice?: PreparedInvoiceMeta;
}
