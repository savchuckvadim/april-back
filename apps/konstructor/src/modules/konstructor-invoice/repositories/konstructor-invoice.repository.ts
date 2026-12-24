import { PageSlice, PageWindow } from '@lib/shared';
import {
    AllocationRelease,
    InvoiceAllocation,
    InvoiceActionResult,
    InvoiceAllocationInput,
    InvoiceFilter,
    InvoicePaymentChange,
    InvoicePaymentFootprint,
    InvoiceStatus,
    IssuedInvoice,
    IssuedInvoiceInput,
    IssuedNumberQuery,
    IssuedNumberRow,
    JournalWriteResult,
} from '../type/konstructor-invoice.type';

/**
 * Журнал выданных счетов: доступ к данным.
 *
 * Абстрактный класс, а не интерфейс: он же токен провайдера Nest (так же
 * устроен `InnerDealRepository`). Доменные типы наружу, Prisma остаётся
 * внутри реализации.
 */
export abstract class KonstructorInvoiceRepository {
    /**
     * Записать выданный счёт как версию номера. Ключ версии — «реквизиты +
     * номер + отпечаток состава». Тот же состав — та же строка (обновляются
     * файл и время), другой состав под тем же номером — новая строка
     * `version = max + 1`, прежние версии этой же сделки получают
     * `superseded_at`. Номер уже выдан по другой сделке: её версии не
     * трогаются, исход `conflict` (новая строка) или `taken` (тот же состав:
     * строка другой сделки не переносится, счёт не записан). Строки до 14.12
     * без отпечатка сравниваются по отпечатку, посчитанному из их полей, и
     * получают его при совпадении.
     */
    abstract saveIssued(
        input: IssuedInvoiceInput & { readonly fingerprint: string },
    ): Promise<JournalWriteResult>;

    abstract findById(id: string): Promise<IssuedInvoice | null>;

    /** Все версии номера у реквизитов, свежие первыми. */
    abstract findByRqNumber(
        providerRqId: number,
        number: string,
    ): Promise<IssuedInvoice[]>;

    /** Id портала по домену. null — такого портала нет. */
    abstract findPortalId(domain: string): Promise<number | null>;

    /**
     * Все версии счёта с этим номером на портале. `providerInn` сужает поиск
     * до поставщика, когда 1С прислала ИНН организации-получателя: у разных
     * поставщиков номера считаются отдельно и могут совпасть.
     */
    abstract findByNumber(
        portalId: number,
        number: string,
        providerInn?: string | null,
    ): Promise<IssuedInvoice[]>;

    /**
     * Номера неаннулированных счетов портала, в которых есть хотя бы одна
     * подстрока `query.digits` или которые равны одному из `query.exact`.
     * Только номер и ИНН организации, без повторов (GROUP BY): дальше номера
     * сравнивает вызывающий. Один запрос.
     */
    abstract findIssuedNumbers(
        portalId: number,
        query: IssuedNumberQuery,
    ): Promise<IssuedNumberRow[]>;

    /**
     * Все версии счетов портала с одним из номеров (разные написания одного
     * номера, номера страницы админки). `providerInn` сужает до поставщика.
     * Один запрос.
     */
    abstract findByNumbers(
        portalId: number,
        numbers: readonly string[],
        providerInn?: string | null,
    ): Promise<IssuedInvoice[]>;

    /** Неоплаченные и частично оплаченные счета нескольких клиентов: один запрос. */
    abstract findOpenByClientInns(
        portalId: number,
        clientInns: readonly string[],
    ): Promise<IssuedInvoice[]>;

    /**
     * Неоплаченные и частично оплаченные счета клиента: запасной способ найти
     * счёт, когда в оплате нет номера (сумму сверяет вызывающий).
     */
    abstract findOpenByClientInn(
        portalId: number,
        clientInn: string,
    ): Promise<IssuedInvoice[]>;

    /** Выданные счета портала, свежие первыми. */
    abstract list(
        portalId: number,
        filter: InvoiceFilter,
        window: PageWindow,
    ): Promise<PageSlice<IssuedInvoice>>;

    /**
     * Выданные счета портала, сгруппированные по сделкам. Страница считается
     * по сделкам: свежие первыми, у каждой сделки все её счета (под фильтром).
     */
    abstract listByDeal(
        portalId: number,
        filter: InvoiceFilter,
        window: PageWindow,
    ): Promise<PageSlice<IssuedInvoice[]>>;

    /**
     * Оплаченные полностью и частично счета сделки: по ним считается итог
     * оплат в карточке.
     */
    abstract findPaidByDeal(
        portalId: number,
        dealId: number,
    ): Promise<IssuedInvoice[]>;

    /**
     * Перераспределить оплату одной транзакцией: снять активные доли
     * (`release`), записать новые (`allocate`) и пересчитать статус, сумму и
     * дату оплаты у каждого затронутого счёта. Возвращает затронутые счета до
     * и после.
     */
    abstract reallocate(
        release: AllocationRelease | null,
        allocate: readonly InvoiceAllocationInput[],
    ): Promise<InvoicePaymentChange[]>;

    /** Доли платежей по счёту, свежие первыми (и снятые тоже). */
    abstract findAllocations(invoiceId: string): Promise<InvoiceAllocation[]>;

    /** Активные доли платежа 1С (по GUID поступления). */
    abstract findActiveAllocationsByPayment(
        portalId: number,
        paymentId: string,
    ): Promise<InvoiceAllocation[]>;

    /** Активные доли операции. */
    abstract findActiveAllocationsByOperation(
        operationId: string,
    ): Promise<InvoiceAllocation[]>;

    /**
     * Счета сделки, свежие первыми, все версии; `variantSmartId` сужает до
     * одного варианта комплекта. Один запрос к базе.
     */
    abstract findByDeal(
        portalId: number,
        dealId: number,
        variantSmartId?: number | null,
    ): Promise<IssuedInvoice[]>;

    /**
     * Следы оплат по счетам: активные доли платежей 1С (`released_at` пуст) и
     * любая история (доли в том числе снятые, операции `onec_payments` со
     * ссылкой на счёт). Фиксированное число запросов на все счета.
     */
    abstract findPaymentFootprint(
        invoiceIds: readonly string[],
    ): Promise<InvoicePaymentFootprint>;

    /**
     * Аннулировать счёт: статус `cancelled`, время и автор. Проверка и
     * запись в одной транзакции. Отказ — при оплате, активных долях и уже
     * аннулированном счёте.
     */
    abstract cancel(
        id: string,
        userId: number | null,
    ): Promise<InvoiceActionResult>;

    /** Вернуть аннулированный счёт в `issued`, очистив `cancelled_*`. */
    abstract restore(id: string): Promise<InvoiceActionResult>;

    /**
     * Удалить строку журнала совсем. Только аннулированный счёт без активных
     * долей; доли платежей удаляются каскадом, оплаты 1С остаются без счёта.
     * В ответе удалённый счёт (до удаления).
     */
    abstract remove(id: string): Promise<InvoiceActionResult>;

    /**
     * Какие из счетов имеют выданную ссылку на оплату (таблица
     * `konstructor_invoice_pay_links`). Один запрос на все счета.
     */
    abstract findPayLinkedIds(
        invoiceIds: readonly string[],
    ): Promise<Set<string>>;

    /** Временная ручка backfill: записать отпечаток строке без него. */
    abstract setFingerprint(id: string, fingerprint: string): Promise<void>;

    /** Строки портала без отпечатка (до 14.12). */
    abstract findWithoutFingerprint(portalId: number): Promise<IssuedInvoice[]>;

    /** Чистка журнала: сколько строк удалено. */
    abstract deleteStale(
        portalId: number,
        status: InvoiceStatus,
        olderThan: Date,
    ): Promise<number>;
}
