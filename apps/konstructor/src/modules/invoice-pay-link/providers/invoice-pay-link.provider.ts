import type { PayLinkStatus } from '../type/invoice-pay-link.type';

/** Что нужно сервису, чтобы выдать ссылку на оплату счёта. */
export interface InvoicePayLinkInput {
    /** Id версии счёта в журнале: сервис идемпотентен по нему. */
    readonly externalId: string;
    /** Организация на стороне сервиса (для april-connect: april | kavkaz | ip). */
    readonly siteKey: string;
    readonly invoiceNumber: string;
    /** К оплате, рубли. */
    readonly amount: number;
    /** Адрес для чека (54-ФЗ). */
    readonly customerEmail: string;
    readonly description: string;
    readonly dealId: number;
}

/** Выданная сервисом ссылка. */
export interface InvoicePayLinkResult {
    readonly payUrl: string;
    readonly qrUrl: string | null;
    readonly status: PayLinkStatus;
    readonly externalId: string;
}

/** Вид сбоя сервиса: от него зависят текст менеджеру и уровень записи в лог. */
export type PayLinkFailureKind = 'unavailable' | 'rejected' | 'not_configured';

/**
 * Сбой сервиса ссылок в нейтральном виде: клиент сервиса переводит свои
 * ошибки сюда, и дальше по коду о нём ничего не знают. В `message` нет
 * ключей и тела запроса.
 */
export class PayLinkProviderError extends Error {
    constructor(
        readonly kind: PayLinkFailureKind,
        message: string,
        /** Класс исходной ошибки: ключ троттлинга записи в лог. */
        readonly origin: string,
    ) {
        super(message);
        this.name = 'PayLinkProviderError';
    }
}

/**
 * Сервис, который выдаёт ссылки на оплату счетов. Абстрактный класс служит и
 * токеном Nest: у каждого портала сервис может быть свой.
 */
export abstract class InvoicePayLinkProvider {
    /** Код сервиса, он хранится в строке ссылки (`PayLinkProviderCode`). */
    abstract readonly code: string;

    /**
     * Выдать ссылку. Повтор с тем же `externalId` возвращает ту же ссылку.
     * @throws PayLinkProviderError любой сбой сервиса
     */
    abstract create(input: InvoicePayLinkInput): Promise<InvoicePayLinkResult>;
}
