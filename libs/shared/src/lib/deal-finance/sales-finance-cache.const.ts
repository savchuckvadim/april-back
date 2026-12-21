/**
 * Адрес кэша «Финансы → Продажи» (kpi-report-sales, sales-finance) в
 * центральном AppCache — общий для приложения-владельца и тех, кто его
 * сбрасывает (event-sales при правке источника продажи). Одна константа
 * версии: сменилась версия — сброс из других приложений идёт по новой, а
 * не молча мимо (magic string в двух приложениях разошёлся бы).
 *
 * Адрес AppCache: app = {@link SALES_FINANCE_CACHE_PREFIX}, domain, key —
 * `{section}:…` (см. {@link salesFinanceClosedMonthKey}).
 */

// v2: в сделки добавлены companyId/companyName — месячные сегменты,
// закэшированные до этого, несовместимы. Старые ключи v1 умрут по TTL.
// v3: сделки обзавелись companyColor (перспектива) — старые v2-ключи в
// кэше без этого поля инвалидируются сменой префикса (протухнут по TTL).
// v4: closed/hot сделки обзавелись quantity, hot — paidMonths (кол-во
// товара и предоплаченные месяцы) — старые v3-ключи протухнут по TTL.
// v5: + contractTypeCode/companyClientType (оба DTO) и contractStart/
// contractEnd у горячих (pbx-fields) — старые v4-ключи протухнут по TTL.
// v6: + contractTypeName (live-словарь типов договора), opMHistory у
// горячих, кэш товарных строк per-сделка (версия по DATE_MODIFY).
// v8: закрытый месяц — ОБЩИЙ на домен (все выигранные сделки воронки за
// месяц, отбор ответственных — в памяти после чтения); прежние ключи
// месяца по составу сотрудников (closed:month:{месяц}:{сотрудники}) не
// читаются — страница сотрудника, команда и AI видят один и тот же месяц.
// v9 (21.12.2026): + saleSourceCodes/saleSourceNames (источники продажи из
// поля основной сделки op_sale_source); названия в кэш не кладутся — они
// подставляются при отдаче из каталога портала.
export const SALES_FINANCE_CACHE_PREFIX = 'sales-finance:v9' as const;

/** Сегменты ключей кэша (между prefix/domain и деталями). */
export const SALES_FINANCE_CACHE_SECTIONS = {
    CLOSED: 'closed',
    HOT: 'hot',
    MONTH: 'month',
    RESULT: 'result',
    /** Товарные строки одной сделки (версия по DATE_MODIFY). */
    ROWS: 'rows',
    /** Живые словари полей (типы договора). */
    DICT: 'dict',
} as const;

/**
 * Ключ закрытого месяца ВНУТРИ app AppCache (без префикса и домена):
 * `closed:month:{yyyy-MM}` — все выигранные сделки домена за месяц.
 */
export function salesFinanceClosedMonthKey(month: string): string {
    const { CLOSED, MONTH } = SALES_FINANCE_CACHE_SECTIONS;
    return `${CLOSED}:${MONTH}:${month}`;
}

/**
 * Префикс смёрженных итогов закрытых продаж внутри app AppCache
 * (`closed:result:`): итог живёт минуты, но после правки его тоже сбрасывают,
 * чтобы изменение было видно сразу.
 */
export function salesFinanceClosedResultKeyPrefix(): string {
    const { CLOSED, RESULT } = SALES_FINANCE_CACHE_SECTIONS;
    return `${CLOSED}:${RESULT}:`;
}
