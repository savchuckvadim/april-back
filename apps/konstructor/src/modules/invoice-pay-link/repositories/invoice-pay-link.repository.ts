import type {
    InvoicePayLink,
    InvoicePayLinkSaveInput,
} from '../type/invoice-pay-link.type';

/**
 * Ссылки на оплату счетов: доступ к данным. Абстрактный класс служит и
 * токеном провайдера Nest.
 */
export abstract class InvoicePayLinkRepository {
    /** Ссылка версии счёта у сервиса; нет — null. */
    abstract findByInvoice(
        invoiceId: string,
        provider: string,
    ): Promise<InvoicePayLink | null>;

    /**
     * Ссылки сразу по многим счетам, один запрос (список счетов без N+1).
     * Если у счёта ссылки нескольких сервисов, берётся самая свежая.
     */
    abstract findByInvoices(
        invoiceIds: readonly string[],
    ): Promise<Map<string, InvoicePayLink>>;

    /**
     * Записать новую ссылку. Строка у той же версии счёта и сервиса уже есть
     * (двойной клик, параллельный запрос): существующая не меняется, ответ
     * `created: false`. Комментарий в сделку пишет только тот, кто создал.
     */
    abstract create(
        input: InvoicePayLinkSaveInput,
    ): Promise<{ link: InvoicePayLink; created: boolean }>;
}
