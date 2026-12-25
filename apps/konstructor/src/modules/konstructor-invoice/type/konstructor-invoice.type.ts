/**
 * Журнал выданных счетов конструктора.
 *
 * По одной сделке менеджер выставляет несколько счетов: варианты комплекта,
 * переделки, наборы для сравнения. Какой из них оплатят, заранее неизвестно,
 * и спрашивать об этом менеджера нет смысла. Слепок сборки
 * (`bx_document_deals`) при каждом сохранении перезаписывается, поэтому по
 * нему уже нельзя понять, что было в оплаченном счёте.
 *
 * Поэтому в момент сборки счёта пишется строка журнала с тем, что напечатано
 * в самом счёте. Позже оплата из 1С находит по ней сделку и комплект.
 */

/** Жизнь счёта в журнале. */
export const INVOICE_STATUS = {
    /** Номер выдан, счёт сформирован, оплаты пока нет. */
    issued: 'issued',
    /** Оплачен не полностью: платежи 1С покрыли часть суммы. */
    partial: 'partial',
    /** Платежи 1С покрыли сумму счёта (с допуском в копейку). */
    paid: 'paid',
    /** Счёт аннулирован менеджером; оплаты по нему нет. */
    cancelled: 'cancelled',
} as const;

export type InvoiceStatus =
    (typeof INVOICE_STATUS)[keyof typeof INVOICE_STATUS];

/** Из какого набора счёт: общий или один из наборов для сравнения. */
export const INVOICE_SET_KIND = {
    general: 'general',
    alternative: 'alternative',
} as const;

export type InvoiceSetKind =
    (typeof INVOICE_SET_KIND)[keyof typeof INVOICE_SET_KIND];

/** Строка счёта в том виде, в каком она напечатана в документе. */
export interface InvoiceRow {
    readonly name: string;
    readonly quantity: number;
    readonly sum: number;
}

/**
 * Что записать в журнал при сборке счёта. Собирается там, где известны и
 * номер из счётчика, и состав документа.
 */
export interface IssuedInvoiceInput {
    readonly portalId: number;
    readonly domain: string;
    readonly dealId: number;
    /** Элемент смарта «Варианты комплекта», по которому выставлен счёт. */
    readonly variantSmartId?: number | null;
    /** Кто выставил счёт (пользователь сессии или запроса КП). */
    readonly userId?: number | null;
    /** Менеджер из подписи счёта (ответственный сделки); не известен — null. */
    readonly managerUserId?: number | null;

    /** Реквизиты поставщика (`rqs.id`): счётчик номеров считает по ним. */
    readonly providerRqId: number;
    readonly providerName?: string | null;
    readonly providerInn?: string | null;

    readonly number: string;
    readonly issuedAt: Date;

    /** ИНН клиента бывает пустым: счёт разрешили без ИНН. */
    readonly clientInn?: string | null;
    readonly clientName?: string | null;
    /** Тип клиента (`ClientTypeEnum`): физлицо, ИП, организация и т.д. */
    readonly clientType?: string | null;

    readonly sum: number;

    readonly setKind?: InvoiceSetKind;
    readonly setIndex?: number | null;
    readonly complectCode?: string | null;
    readonly complectTitle?: string | null;
    readonly contractType?: string | null;
    readonly supplyTitle?: string | null;
    readonly rows?: readonly InvoiceRow[];
    readonly fileUrl?: string | null;
    /** Id файла счёта на Диске Битрикса; Диск его не вернул — null. */
    readonly diskFileId?: number | null;
    /**
     * Отпечаток состава (lib/invoice-fingerprint.ts): ключ версии под номером.
     * Не задан — сервис считает его по полям счёта.
     */
    readonly fingerprint?: string;
    /** Замороженный состав счёта для детализации 1С. */
    readonly snapshot?: InvoiceSnapshot | null;
}

/**
 * Поставщик документа в журнале: портал и реквизиты. Портал находится по
 * домену, реквизиты по `providerId` запроса через `ProviderService`, как их
 * берут КП и счёт.
 */
/** Номер выданного счёта с ИНН нашей организации: для сверки номеров из оплат 1С. */
export interface IssuedNumberRow {
    /** Номер, как он записан в журнале. */
    readonly number: string;
    /** ИНН организации-поставщика счёта. */
    readonly providerInn: string | null;
}

/** Номер выданного счёта, совпавший с кандидатом из оплаты 1С. */
export interface IssuedNumberMatch extends IssuedNumberRow {
    /** Номер в виде `normalizeInvoiceNumber`: общий у кандидата и журнала. */
    readonly key: string;
}

/**
 * Чем отбирать номера журнала: подстрока из цифр (самая длинная группа
 * кандидата) или точное значение (у кандидата нет группы из 2 цифр).
 */
export interface IssuedNumberQuery {
    readonly digits: readonly string[];
    readonly exact: readonly string[];
}

export interface InvoiceProviderRefs {
    readonly portalId: number;
    readonly providerRqId: number;
    readonly providerName: string | null;
    readonly providerInn: string | null;
}

/** Запись журнала в доменном виде: числа вместо Decimal, без Prisma-типов. */
export interface IssuedInvoice {
    readonly id: string;
    readonly portalId: number;
    readonly domain: string;
    readonly dealId: number;
    readonly variantSmartId: number | null;
    /** Кто выдал счёт (пользователь Битрикса). */
    readonly userId: number | null;
    /**
     * Менеджер, чьё имя в счёте: ответственный сделки. У строк до 23.12 и у
     * счетов старых фронтов пусто; менеджером счёта тогда считается `userId`
     * (см. `invoiceManagerId`).
     */
    readonly managerUserId: number | null;
    readonly providerRqId: number;
    readonly providerName: string | null;
    readonly providerInn: string | null;
    readonly number: string;
    readonly issuedAt: Date;
    readonly clientInn: string | null;
    readonly clientName: string | null;
    readonly clientType: string | null;
    readonly sum: number;
    readonly setKind: InvoiceSetKind;
    readonly setIndex: number | null;
    readonly complectCode: string | null;
    readonly complectTitle: string | null;
    readonly contractType: string | null;
    readonly supplyTitle: string | null;
    readonly rows: readonly InvoiceRow[];
    readonly fileUrl: string | null;
    /** Id файла счёта на Диске Битрикса; null — Диск id не вернул. */
    readonly diskFileId: number | null;
    readonly status: InvoiceStatus;
    readonly paidAt: Date | null;
    readonly paidSum: number | null;
    /** Когда счёт аннулировали; у счёта в работе null. */
    readonly cancelledAt: Date | null;
    /** Кто аннулировал (пользователь Битрикса). */
    readonly cancelledByUserId: number | null;
    /** Отпечаток состава; у строк до 14.12 пуст и считается по полям строки. */
    readonly fingerprint: string | null;
    /** Порядковый номер версии под этим номером, с 1. */
    readonly version: number;
    /** У номера есть версия новее; оплаты этой версии сохраняются. */
    readonly supersededAt: Date | null;
    readonly snapshot: InvoiceSnapshot | null;
}

/**
 * Замороженный состав счёта (версия 1): всё, что запрос генерации знал о
 * наборе этого счёта. Печатные данные Word/PDF сюда не входят: наружу сборка
 * их не отдаёт. Детализация для 1С читает снимок и соответствия справочникам.
 */
export interface InvoiceSnapshot {
    readonly v: 1;
    /** Набор счёта как в запросе: строки с ценами, мерой, скидкой, комплектом, поставкой. */
    readonly set: unknown;
    readonly recipient: unknown;
    readonly manager: unknown;
    readonly clientType: string | null;
    readonly contractType: string | null;
    readonly contract: unknown;
    readonly supply: unknown;
    /** Срок оплаты счёта из запроса. */
    readonly invoiceDate: string | null;
    /** Инфоблоки наполнения из запроса (группы с блоками). */
    readonly complect: unknown;
}

/** Как прошла запись счёта в журнал. */
export const JOURNAL_WRITE_OUTCOME = {
    /** Номер встречается впервые. */
    created: 'created',
    /** Тот же номер и тот же состав: строка та же, обновлены файл и время. */
    same: 'same',
    /** Тот же состав, а счёт был аннулирован: строка возвращена в работу. */
    restored: 'restored',
    /** Номер уже был с другим составом: новая версия, прежние помечены заменёнными. */
    version: 'version',
    /**
     * Номер уже выдан по другой сделке: новая строка записана отдельно,
     * счета другой сделки заменёнными не помечаются. Конфликт номера: в лог
     * и Telegram, при оплате обе версии — кандидаты.
     */
    conflict: 'conflict',
    /**
     * Тот же номер и тот же состав уже выданы по другой сделке: строка
     * другой сделки не тронута, этот счёт в журнал не записан.
     */
    taken: 'taken',
} as const;

export type JournalWriteOutcome =
    (typeof JOURNAL_WRITE_OUTCOME)[keyof typeof JOURNAL_WRITE_OUTCOME];

/** Итог записи: строка журнала и прежние версии того же номера. */
export interface JournalWriteResult {
    readonly invoice: IssuedInvoice;
    readonly outcome: JournalWriteOutcome;
    /** Прежние версии номера (до записи), свежие первыми. */
    readonly previous: readonly IssuedInvoice[];
}

/** Доля платежа 1С на конкретный счёт. */
export interface InvoiceAllocationInput {
    readonly portalId: number;
    /** Строка операции `onec_payments`. */
    readonly operationId: string;
    /** GUID документа поступления в 1С. */
    readonly paymentId: string;
    readonly invoiceId: string;
    readonly sum: number;
    readonly paymentDate: Date | null;
}

/** Доля платежа в журнале. */
export interface InvoiceAllocation extends InvoiceAllocationInput {
    readonly id: string;
    readonly createdAt: Date | null;
    /** Доля снята (отмена, перепроведение, отвязка). */
    readonly releasedAt: Date | null;
}

/** Что снять перед новым распределением. */
export interface AllocationRelease {
    /** Все активные доли этого платежа 1С. */
    readonly paymentId?: string;
    /** Все активные доли этой операции. */
    readonly operationId?: string;
}

/** Счёт до и после пересчёта оплат. */
export interface InvoicePaymentChange {
    readonly before: IssuedInvoice;
    readonly after: IssuedInvoice;
    /** Сколько эта операция положила на счёт (0 — доли сняты). */
    readonly allocated: number;
    /** Сколько снято с этого счёта прежних долей. */
    readonly released: number;
}

/** Фильтр списка выданных счетов портала (отладка и панель бухгалтера). */
export interface InvoiceFilter {
    /** Счета, выданные начиная с этой даты. */
    readonly from?: Date | null;
    /** Счета, выданные до этой даты включительно. */
    readonly to?: Date | null;
    readonly dealId?: number | null;
    /** Вариант комплекта (элемент смарта «Варианты комплекта»). */
    readonly variantSmartId?: number | null;
    readonly clientInn?: string | null;
    readonly clientType?: string | null;
    /** Номер счёта целиком. */
    readonly number?: string | null;
    readonly status?: InvoiceStatus | null;
}

/** Счета одной сделки: общая шапка и итоги по оплате. */
export interface InvoiceDealGroup {
    readonly dealId: number;
    /** Клиент, поставщик и тип берутся из свежего счёта сделки. */
    readonly clientName: string | null;
    readonly clientInn: string | null;
    readonly clientType: string | null;
    readonly providerName: string | null;
    readonly lastIssuedAt: Date;
    /** Сумма всех счетов сделки, кроме отменённых. */
    readonly totalSum: number;
    readonly paidSum: number;
    readonly issuedCount: number;
    readonly paidCount: number;
    /** Свежие первыми. */
    readonly invoices: readonly IssuedInvoice[];
}

/** Почему действие над счётом отклонено. */
export const INVOICE_ACTION_DENIAL = {
    /** Такого счёта нет. */
    notFound: 'not_found',
    /** По счёту есть оплата или активные доли платежей 1С. */
    hasPayments: 'has_payments',
    /** У счёта есть история оплат (доли, в том числе снятые, или операции 1С): удалять нельзя. */
    hasHistory: 'has_history',
    /** Счёт уже аннулирован. */
    alreadyCancelled: 'already_cancelled',
    /** Счёт не аннулирован: вернуть или удалить можно только аннулированный. */
    notCancelled: 'not_cancelled',
} as const;

export type InvoiceActionDenial =
    (typeof INVOICE_ACTION_DENIAL)[keyof typeof INVOICE_ACTION_DENIAL];

/** Итог аннулирования, возврата или удаления счёта. */
export type InvoiceActionResult =
    | { readonly ok: true; readonly invoice: IssuedInvoice }
    | {
          readonly ok: false;
          readonly denial: InvoiceActionDenial;
          /** Счёт, которому отказали; для отказа «не найден» его нет. */
          readonly invoice?: IssuedInvoice;
      };

/**
 * Следы оплат по счетам: у каких есть активные доли платежей и у каких есть
 * любая история (доли активные и снятые, операции 1С со ссылкой на счёт).
 */
export interface InvoicePaymentFootprint {
    readonly active: ReadonlySet<string>;
    readonly history: ReadonlySet<string>;
}

/** Что менеджеру можно сделать со счётом сейчас. */
export interface InvoiceActionFlags {
    readonly canCancel: boolean;
    readonly canRestore: boolean;
    readonly canRemove: boolean;
}
