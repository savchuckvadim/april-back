import { PageSlice, PageWindow } from '@lib/shared';
import {
    OnecPaymentInput,
    OnecPaymentFilter,
    OnecPaymentRecord,
    OnecPaymentResult,
} from '../type/onec-payment.type';

/**
 * Оплаты из 1С: доступ к данным. Абстрактный класс — он же токен провайдера
 * Nest (как у журнала выданных счетов). Наружу доменные типы.
 */
export abstract class OnecPaymentRepository {
    /**
     * Принять платёж. Пара «портал + платёж 1С + статус» уникальна: повторный
     * запрос 1С возвращает уже записанную строку, `created: false`.
     *
     * Исключения — повторное проведение и исправленный документ: 1С провела
     * документ, отменила и провела снова (тот же GUID), или бухгалтер
     * исправил сумму или расшифровку и перепровёл. Если после строки с этим
     * статусом пришла строка с противоположным, или у оплаты изменилось тело,
     * строка открывается заново (`reopened`):
     * новые данные, состояние queued, счёт ищется с нуля.
     */
    abstract accept(
        portalId: number,
        input: OnecPaymentInput,
    ): Promise<{
        record: OnecPaymentRecord;
        created: boolean;
        reopened: boolean;
    }>;

    abstract findById(id: string): Promise<OnecPaymentRecord | null>;

    /** Операция портала: чужие операции 1С не видит. */
    abstract findForPortal(
        portalId: number,
        id: string,
    ): Promise<OnecPaymentRecord | null>;

    abstract list(
        portalId: number,
        filter: OnecPaymentFilter,
        window: PageWindow,
    ): Promise<PageSlice<OnecPaymentRecord>>;

    /**
     * Найденные оплаты портала (paid с привязанным счётом): временная ручка
     * backfill переносит их в доли.
     */
    abstract findMatchedPaid(portalId: number): Promise<OnecPaymentRecord[]>;

    /** После этого момента по платежу пришла отмена. */
    abstract hasCancelSince(
        portalId: number,
        paymentId: string,
        since: Date | null,
    ): Promise<boolean>;

    /** Найденная оплата того же платежа 1С: её снимает отмена. */
    abstract findMatchedPayment(
        portalId: number,
        paymentId: string,
    ): Promise<OnecPaymentRecord | null>;

    /** Записать итог обработки. */
    abstract saveResult(id: string, result: OnecPaymentResult): Promise<void>;
}
