/** Сбой сервиса пишется в лог уровнем error не чаще раза в это окно на вид сбоя. */
export const PAY_LINK_ERROR_LOG_WINDOW_MS = 30 * 60 * 1000;

/** Коды в теле ответа 400: фронт показывает менеджеру по ним нужную подсказку. */
export const PAY_LINK_ERROR_CODES = {
    disabled: 'PAY_LINK_DISABLED',
    journalDisabled: 'PAY_LINK_JOURNAL_DISABLED',
    invoiceNotFound: 'PAY_LINK_INVOICE_NOT_FOUND',
    notIndividual: 'PAY_LINK_NOT_INDIVIDUAL',
    statusNotAllowed: 'PAY_LINK_STATUS_NOT_ALLOWED',
    superseded: 'PAY_LINK_SUPERSEDED',
    nothingToPay: 'PAY_LINK_NOTHING_TO_PAY',
    providerUnknown: 'PAY_LINK_PROVIDER_UNKNOWN',
    invalidEmail: 'PAY_LINK_INVALID_EMAIL',
    rejected: 'PAY_LINK_REJECTED',
    amountChanged: 'PAY_LINK_AMOUNT_CHANGED',
    unavailable: 'PAY_LINK_UNAVAILABLE',
    notConfigured: 'PAY_LINK_NOT_CONFIGURED',
} as const;

export type PayLinkErrorCode =
    (typeof PAY_LINK_ERROR_CODES)[keyof typeof PAY_LINK_ERROR_CODES];

export const PAY_LINK_MESSAGES = {
    disabled:
        'Ссылка на оплату выключена на портале: включите настройку «Ссылка на оплату счёта для физлиц»',
    journalDisabled:
        'Журнал счетов на портале выключен: настройка конструктора «Счета в конструкторе: журнал и вкладка»',
    invoiceNotFound: 'Счёт не найден в этой сделке',
    notIndividual: 'Ссылка на оплату доступна только для счетов физлиц',
    statusNotAllowed:
        'Ссылку на оплату можно создать только для выданного или частично оплаченного счёта',
    superseded:
        'Счёт заменён новой версией: создайте ссылку на оплату для актуального счёта',
    nothingToPay: 'По счёту нечего оплачивать: остаток к оплате равен нулю',
    providerUnknown:
        'Для поставщика этого счёта не настроена организация на сервере оплат',
    invalidEmail: 'Укажите корректный e-mail клиента: он нужен для чека',
    rejected:
        'Сервис оплат не принял данные счёта: проверьте сумму и e-mail клиента',
    amountTooLarge: 'Сумма больше допустимой для оплаты по ссылке',
    unavailable: 'Сервис оплат не отвечает, попробуйте позже',
    notConfigured:
        'Сервис оплат не настроен или отклонил ключ: проверьте ключ сервера оплат в настройках вендора (админка) и обратитесь к администратору',
} as const;
