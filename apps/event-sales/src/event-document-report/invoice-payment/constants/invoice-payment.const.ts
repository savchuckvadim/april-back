/** Тип события и действие строки «ОП KPI» / «ОП История» об оплате счёта. */
export const INVOICE_PAYMENT_KPI_TITLE = 'Счет оплачен';

/** «ОП Текущий статус» карточки после оплаты и после её отмены. */
export const INVOICE_PAYMENT_STATUS_TEXT = {
    paid: 'Счет оплачен',
    partial: 'Счет оплачен частично',
    cancelled: 'Оплата счета отменена',
} as const;

/** Ключи команд пишущей пачки. */
export const INVOICE_PAYMENT_CMD = {
    company: 'pay_company',
    deal: 'pay_deal',
    timeline: 'pay_timeline',
} as const;

/** Пауза перед повторной попыткой занять слот сделки. */
export const INVOICE_PAYMENT_SLOT_RETRY_DELAY_MS = 3000;

/**
 * Потолок перекладываний (12,5 минуты): дальше — ошибка. Больше паузы ядра
 * Битрикса при лимите времени метода (до 10 минут) — иначе оплата, ждущая
 * её, не отметилась бы в сделке.
 */
export const INVOICE_PAYMENT_MAX_SLOT_RETRIES = 250;
