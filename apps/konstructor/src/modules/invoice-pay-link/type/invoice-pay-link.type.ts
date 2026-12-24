/**
 * Ссылка на оплату счёта физлица: доменные типы без Prisma.
 *
 * Сервис, который выдаёт ссылки, подключаемый: сейчас это сервер оплат СБП
 * (`april_connect`), у другого портала может быть свой. Код сервиса лежит в
 * строке ссылки, так что смена сервиса у портала не ломает прежние ссылки.
 */

/** Сервисы ссылок на оплату. */
export const PAY_LINK_PROVIDER = {
    aprilConnect: 'april_connect',
} as const;

export type PayLinkProviderCode =
    (typeof PAY_LINK_PROVIDER)[keyof typeof PAY_LINK_PROVIDER];

/** Статус ссылки со слов сервиса при выдаче; вебхука об оплате пока нет. */
export const PAY_LINK_STATUS = {
    pending: 'pending',
    paid: 'paid',
    unknown: 'unknown',
} as const;

export type PayLinkStatus =
    (typeof PAY_LINK_STATUS)[keyof typeof PAY_LINK_STATUS];

/** Сохранённая ссылка на оплату версии счёта. */
export interface InvoicePayLink {
    readonly id: string;
    readonly portalId: number;
    /** Строка журнала `konstructor_invoices` (версия счёта). */
    readonly invoiceId: string;
    readonly provider: string;
    /** Организация на сервере оплат: april | kavkaz | ip. */
    readonly siteKey: string;
    /** Идентификатор у сервиса: id версии счёта в журнале. */
    readonly externalId: string;
    readonly payUrl: string;
    readonly qrUrl: string | null;
    readonly status: PayLinkStatus;
    readonly customerEmail: string;
    /** Сумма, на которую выдана ссылка, рубли. */
    readonly amount: number;
    readonly createdByUserId: number | null;
    readonly createdAt: Date;
    readonly updatedAt: Date;
}

/** Что записать при выдаче или повторном запросе ссылки. */
export interface InvoicePayLinkSaveInput {
    readonly portalId: number;
    readonly invoiceId: string;
    readonly provider: string;
    readonly siteKey: string;
    readonly externalId: string;
    readonly payUrl: string;
    readonly qrUrl: string | null;
    readonly status: PayLinkStatus;
    readonly customerEmail: string;
    readonly amount: number;
    readonly createdByUserId: number | null;
}

/** Ссылка в ответе API: без служебных полей. */
export interface InvoicePayLinkView {
    readonly payUrl: string;
    readonly qrUrl: string | null;
    readonly status: PayLinkStatus;
    readonly email: string;
    /** Сумма, на которую выдана ссылка, рубли. */
    readonly amount: number;
    readonly createdAt: string;
    /**
     * Счёт заменён новой версией или аннулирован: ссылка устарела, но сервис
     * оплат может принять по ней деньги.
     */
    readonly stale: boolean;
}
