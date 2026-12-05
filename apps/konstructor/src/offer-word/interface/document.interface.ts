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
 * Метка собранного счёта: номер и набор, из которого он собран. По ней
 * журнал выданных счетов знает, что именно напечатано в документе.
 */
export interface PreparedInvoiceMeta {
    number: string;
    /** 'general' — общий набор, 'alternative' — набор для сравнения. */
    setKind: 'general' | 'alternative';
    /** Индекс в `sets.general` или `sets.alternative` — по `setKind`. */
    setIndex: number;
}

export interface IPreparedDocument<
    T extends DocumentLinkType = OfferDocumentType,
> extends IResultDocumentLink<T> {
    absolutePath: string;
    /** Есть только у счетов: номер и набор (журнал выданных счетов). */
    invoice?: PreparedInvoiceMeta;
}
