/**
 * Оплаты из 1С бухгалтера.
 *
 * 1С присылает платёж (`POST onec/payments`) и сразу получает номер операции.
 * Счёт в журнале выданных счетов ищет воркер конструктора, 1С узнаёт
 * результат, опрашивая операцию (`GET onec/payments/:operationId`).
 */

/** Что прислала 1С: поступление проведено или его отменили. */
export const ONEC_PAYMENT_STATUS = {
    paid: 'paid',
    cancelled: 'cancelled',
} as const;

export type OnecPaymentStatus =
    (typeof ONEC_PAYMENT_STATUS)[keyof typeof ONEC_PAYMENT_STATUS];

/** Где сейчас операция. */
export const ONEC_PAYMENT_STATE = {
    /** Принята, ждёт воркер. */
    queued: 'queued',
    /** Счёт найден, оплата отмечена (или отмена снята). */
    matched: 'matched',
    /** Счёт не найден: разбор в админке. */
    unmatched: 'unmatched',
    /** Привязали к счёту руками в админке. */
    resolved: 'resolved',
    /** Обработка упала: причина в `error`. */
    failed: 'failed',
} as const;

export type OnecPaymentState =
    (typeof ONEC_PAYMENT_STATE)[keyof typeof ONEC_PAYMENT_STATE];

/** Как найден счёт. */
export const ONEC_MATCH_TYPE = {
    /** По номеру счёта из оплаты или из назначения платежа. */
    number: 'number',
    /** По ИНН клиента и сумме, когда номера нет. */
    innSum: 'inn_sum',
    /** Руками в админке. */
    manual: 'manual',
} as const;

export type OnecMatchType =
    (typeof ONEC_MATCH_TYPE)[keyof typeof ONEC_MATCH_TYPE];

/** Счёт 1С, который закрывает поступление (как его присылает модуль 1С). */
export interface OnecPaymentInvoiceRef {
    readonly onecId?: string | null;
    readonly externalInvoiceId?: string | null;
    readonly number?: string | null;
    readonly date?: string | null;
    readonly sum?: number | null;
}

/** Платёж из 1С в доменном виде. */
export interface OnecPaymentInput {
    readonly paymentId: string;
    readonly status: OnecPaymentStatus;
    readonly number?: string | null;
    readonly date?: string | null;
    readonly inn?: string | null;
    readonly sum: number;
    readonly purpose?: string | null;
    readonly orgInn?: string | null;
    readonly invoices?: readonly OnecPaymentInvoiceRef[] | null;
}

/** Портал, от имени которого пришла 1С (нашёлся по ключу обмена). */
export interface OnecPortal {
    readonly portalId: number;
    readonly domain: string;
}

/** Строка `onec_payments` в доменном виде. */
export interface OnecPaymentRecord {
    readonly id: string;
    readonly portalId: number;
    readonly paymentId: string;
    readonly status: OnecPaymentStatus;
    readonly number: string | null;
    readonly paymentDate: Date | null;
    readonly inn: string | null;
    readonly orgInn: string | null;
    readonly sum: number;
    readonly purpose: string | null;
    readonly invoiceId: string | null;
    readonly state: OnecPaymentState;
    readonly matchType: OnecMatchType | null;
    readonly invoices: readonly OnecPaymentInvoiceRef[];
    readonly error: string | null;
    readonly receivedAt: Date | null;
    readonly processedAt: Date | null;
}

/** Итог обработки, который пишется в строку операции. */
export interface OnecPaymentResult {
    readonly state: OnecPaymentState;
    readonly matchType: OnecMatchType | null;
    readonly invoiceId: string | null;
    readonly error: string | null;
}

/** Фильтр списка операций для 1С. */
export interface OnecPaymentListQuery {
    readonly from?: Date | null;
    readonly state?: OnecPaymentState | null;
    readonly limit: number;
}
