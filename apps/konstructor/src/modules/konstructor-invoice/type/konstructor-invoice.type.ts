/**
 * Журнал выданных счетов конструктора.
 *
 * По одной сделке менеджер выставляет несколько счетов: варианты комплекта,
 * переделки, наборы для сравнения. Какой из них оплатят, заранее неизвестно,
 * и спрашивать об этом менеджера нет смысла. Слепок сборки
 * (`bx_document_deals`) при каждом сохранении перезаписывается, поэтому по
 * нему уже нельзя понять, что было в оплаченном счёте.
 *
 * Поэтому в момент сборки счёта пишется строка журнала с тем, что напечатано
 * в самом счёте. Позже оплата из 1С находит по ней сделку и комплект.
 */

/** Жизнь счёта в журнале. */
export const INVOICE_STATUS = {
    /** Номер выдан, счёт сформирован, оплаты пока нет. */
    issued: 'issued',
    /** Оплата пришла из 1С и сопоставлена с этим счётом. */
    paid: 'paid',
    /** Оплату отменили в 1С. */
    cancelled: 'cancelled',
} as const;

export type InvoiceStatus =
    (typeof INVOICE_STATUS)[keyof typeof INVOICE_STATUS];

/** Из какого набора счёт: общий или один из наборов для сравнения. */
export const INVOICE_SET_KIND = {
    general: 'general',
    alternative: 'alternative',
} as const;

export type InvoiceSetKind =
    (typeof INVOICE_SET_KIND)[keyof typeof INVOICE_SET_KIND];

/** Строка счёта в том виде, в каком она напечатана в документе. */
export interface InvoiceRow {
    readonly name: string;
    readonly quantity: number;
    readonly sum: number;
}

/**
 * Что записать в журнал при сборке счёта. Собирается там, где известны и
 * номер из счётчика, и состав документа.
 */
export interface IssuedInvoiceInput {
    readonly portalId: number;
    readonly domain: string;
    readonly dealId: number;
    /** Элемент смарта «Варианты комплекта», по которому выставлен счёт. */
    readonly variantSmartId?: number | null;
    readonly userId?: number | null;

    /** Реквизиты поставщика (`rqs.id`): счётчик номеров считает по ним. */
    readonly providerRqId: number;
    readonly providerName?: string | null;
    readonly providerInn?: string | null;

    readonly number: string;
    readonly issuedAt: Date;

    /** ИНН клиента бывает пустым: счёт разрешили без ИНН. */
    readonly clientInn?: string | null;
    readonly clientName?: string | null;
    /** Тип клиента (`ClientTypeEnum`): физлицо, ИП, организация и т.д. */
    readonly clientType?: string | null;

    readonly sum: number;

    readonly setKind?: InvoiceSetKind;
    readonly setIndex?: number | null;
    readonly complectCode?: string | null;
    readonly complectTitle?: string | null;
    readonly contractType?: string | null;
    readonly supplyTitle?: string | null;
    readonly rows?: readonly InvoiceRow[];
    readonly fileUrl?: string | null;
}

/**
 * Поставщик документа в журнале: портал и реквизиты. Портал находится по
 * домену, реквизиты по `providerId` запроса через `ProviderService`, как их
 * берут КП и счёт.
 */
export interface InvoiceProviderRefs {
    readonly portalId: number;
    readonly providerRqId: number;
    readonly providerName: string | null;
    readonly providerInn: string | null;
}

/** Запись журнала в доменном виде: числа вместо Decimal, без Prisma-типов. */
export interface IssuedInvoice {
    readonly id: string;
    readonly portalId: number;
    readonly domain: string;
    readonly dealId: number;
    readonly variantSmartId: number | null;
    readonly providerRqId: number;
    readonly providerName: string | null;
    readonly providerInn: string | null;
    readonly number: string;
    readonly issuedAt: Date;
    readonly clientInn: string | null;
    readonly clientName: string | null;
    readonly clientType: string | null;
    readonly sum: number;
    readonly setKind: InvoiceSetKind;
    readonly setIndex: number | null;
    readonly complectCode: string | null;
    readonly complectTitle: string | null;
    readonly contractType: string | null;
    readonly supplyTitle: string | null;
    readonly rows: readonly InvoiceRow[];
    readonly fileUrl: string | null;
    readonly status: InvoiceStatus;
    readonly paidAt: Date | null;
    readonly paidSum: number | null;
}

/** Фильтр списка выданных счетов портала (отладка и панель бухгалтера). */
export interface InvoiceFilter {
    /** Счета, выданные начиная с этой даты. */
    readonly from?: Date | null;
    /** Счета, выданные до этой даты включительно. */
    readonly to?: Date | null;
    readonly dealId?: number | null;
    readonly clientInn?: string | null;
    readonly clientType?: string | null;
    /** Номер счёта целиком. */
    readonly number?: string | null;
    readonly status?: InvoiceStatus | null;
}

/** Счета одной сделки: общая шапка и итоги по оплате. */
export interface InvoiceDealGroup {
    readonly dealId: number;
    /** Клиент, поставщик и тип берутся из свежего счёта сделки. */
    readonly clientName: string | null;
    readonly clientInn: string | null;
    readonly clientType: string | null;
    readonly providerName: string | null;
    readonly lastIssuedAt: Date;
    /** Сумма всех счетов сделки, кроме отменённых. */
    readonly totalSum: number;
    readonly paidSum: number;
    readonly issuedCount: number;
    readonly paidCount: number;
    /** Свежие первыми. */
    readonly invoices: readonly IssuedInvoice[];
}
