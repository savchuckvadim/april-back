/**
 * Данные джоба отправки отчёта: тело отчёта + адрес доставки результата.
 * Тип тела задаёт event-sales (EventSalesFlowDto) — библиотека его не знает.
 */
export interface EventFlowJobPayload<TDto> {
    operationId: string;
    domain: string;
    /** Куда пушить готовый результат; пусто — клиент дойдёт поллингом. */
    socketId?: string;
    dto: TDto;
    /**
     * Сколько раз джоб перекладывали из-за занятого слота (тот же клиент
     * обрабатывается прямо сейчас либо домен выбрал свой лимит). Счётчик —
     * защита от вечной перекладки: см. EventFlowProcessor.
     */
    slotRetries?: number;
}

/** Прошлый провал операции — его время делает id джоба повтора своим. */
export interface EventFlowPreviousFailure {
    finishedAt?: string | null;
}

/**
 * Id джоба. Первая отправка — id операции: два одинаковых запроса не
 * породят два прогона. Повтор упавшей операции — свой id: прежний джоб Bull
 * удаляет не мгновенно, и `add` с тем же id молча не добавил бы ничего
 * (операция зависла бы в `queued`). Id выводится из времени падения,
 * поэтому два одновременных «Повторить» по одному провалу — один прогон.
 */
export const eventFlowJobId = (
    operationId: string,
    failed: EventFlowPreviousFailure | null,
): string => {
    if (!failed) return operationId;
    const failedAt = Date.parse(failed.finishedAt ?? '');
    return `${operationId}:retry:${Number.isFinite(failedAt) ? failedAt : Date.now()}`;
};
