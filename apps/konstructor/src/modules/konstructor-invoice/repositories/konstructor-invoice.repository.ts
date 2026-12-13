import { PageSlice, PageWindow } from '@lib/shared';
import {
    InvoiceFilter,
    InvoiceStatus,
    IssuedInvoice,
    IssuedInvoiceInput,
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
     * Записать выданный счёт. Номер уникален в пределах реквизитов
     * поставщика (так считает счётчик), поэтому повторная сборка того же
     * номера обновляет строку: менеджер мог пересобрать документ.
     */
    abstract upsertIssued(input: IssuedInvoiceInput): Promise<IssuedInvoice>;

    abstract findById(id: string): Promise<IssuedInvoice | null>;

    /** Строка журнала с этим номером у этих реквизитов (ключ upsert). */
    abstract findIssued(
        providerRqId: number,
        number: string,
    ): Promise<IssuedInvoice | null>;

    /** Id портала по домену. null — такого портала нет. */
    abstract findPortalId(domain: string): Promise<number | null>;

    /**
     * Счёт по номеру. `providerInn` сужает поиск до поставщика, когда 1С
     * прислала ИНН организации-получателя: у разных поставщиков номера
     * считаются отдельно и могут совпасть.
     */
    abstract findByNumber(
        portalId: number,
        number: string,
        providerInn?: string | null,
    ): Promise<IssuedInvoice[]>;

    /**
     * Неоплаченные счета клиента на эту сумму: запасной способ найти счёт,
     * когда в оплате нет номера.
     */
    abstract findCandidatesByInnAndSum(
        portalId: number,
        clientInn: string,
        sum: number,
    ): Promise<IssuedInvoice[]>;

    abstract markPaid(
        id: string,
        paidAt: Date,
        paidSum: number,
    ): Promise<IssuedInvoice | null>;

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

    /** Все оплаченные счета сделки: по ним считается итог оплат в карточке. */
    abstract findPaidByDeal(
        portalId: number,
        dealId: number,
    ): Promise<IssuedInvoice[]>;

    abstract markCancelled(id: string): Promise<IssuedInvoice | null>;

    /**
     * Оплату отменили в 1С: счёт снова «выдан», отметка оплаты снимается.
     * Повторная оплата того же счёта найдёт его снова.
     */
    abstract markUnpaid(id: string): Promise<IssuedInvoice | null>;

    /** Чистка журнала: сколько строк удалено. */
    abstract deleteStale(
        portalId: number,
        status: InvoiceStatus,
        olderThan: Date,
    ): Promise<number>;
}
