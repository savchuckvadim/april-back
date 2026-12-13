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
     * Исключение — повторное проведение: 1С провела документ, отменила и
     * провела снова (тот же GUID). Если после строки с этим статусом пришла
     * строка с противоположным, строка открывается заново (`reopened`):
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

    /** Найденная оплата того же платежа 1С: её снимает отмена. */
    abstract findMatchedPayment(
        portalId: number,
        paymentId: string,
    ): Promise<OnecPaymentRecord | null>;

    /** Записать итог обработки. */
    abstract saveResult(id: string, result: OnecPaymentResult): Promise<void>;
}
