/**
 * Чистые построители ключей Redis-кэша модуля sales-finance.
 *
 * Схема ключей (читаемая, без хэшей — компоненты фиксированного формата):
 *   sales-finance:{domain}:closed:month:{yyyy-MM}           — закрытый месяц: ВСЕ выигранные сделки домена
 *   sales-finance:{domain}:closed:result:{from}_{to}_{empKey} — смёрженный итог
 *   sales-finance:{domain}:hot:{threshold}:{empKey}         — горячие клиенты
 *
 * Месяц не зависит от состава сотрудников: страница сотрудника, команда и
 * AI-аналитика читают одну и ту же ячейку и отбирают ответственных в
 * памяти, поэтому их числа по одному сотруднику не расходятся.
 */
import {
    SALES_FINANCE_CACHE_PREFIX,
    SALES_FINANCE_CACHE_SECTIONS,
    SalesFinanceCacheScope,
    SalesHotThreshold,
} from '../constants/sales-finance.const';
import { salesFinanceClosedMonthKey } from '@lib/shared/lib/deal-finance/sales-finance-cache.const';

const EMPLOYEES_ALL = 'all';

/** Нормализация фильтра сотрудников: сортировка, дедуп; пусто → 'all'. */
export function buildEmployeesKey(assignedIds?: number[]): string {
    if (!assignedIds || assignedIds.length === 0) return EMPLOYEES_ALL;
    return [...new Set(assignedIds)].sort((a, b) => a - b).join('_');
}

/**
 * Закрытый месяц домена: все выигранные сделки воронки за месяц. Хвост
 * ключа строит lib — по нему же месяц сбрасывает event-sales.
 */
export function buildClosedMonthKey(domain: string, month: string): string {
    return `${SALES_FINANCE_CACHE_PREFIX}:${domain}:${salesFinanceClosedMonthKey(month)}`;
}

export function buildClosedResultKey(
    domain: string,
    dateFrom: string,
    dateTo: string,
    assignedIds?: number[],
): string {
    const { CLOSED, RESULT } = SALES_FINANCE_CACHE_SECTIONS;
    return `${SALES_FINANCE_CACHE_PREFIX}:${domain}:${CLOSED}:${RESULT}:${dateFrom}_${dateTo}_${buildEmployeesKey(assignedIds)}`;
}

/** Штамп версии сделки из DATE_MODIFY: только [a-zA-Z0-9-] (ключ Redis). */
export function buildDealStamp(dateModify: string | undefined): string {
    return String(dateModify ?? 'na').replace(/[^0-9A-Za-z]+/g, '-');
}

/**
 * Товарные строки одной сделки. Версия в ключе = DATE_MODIFY сделки:
 * сделка изменилась → другой ключ → промах; старая ячейка протухнет по TTL.
 */
export function buildRowsKey(
    domain: string,
    dealId: number,
    dealStamp: string,
): string {
    const { ROWS } = SALES_FINANCE_CACHE_SECTIONS;
    return `${SALES_FINANCE_CACHE_PREFIX}:${domain}:${ROWS}:${dealId}:${dealStamp}`;
}

/** Живой словарь типов договора портала (userfield.list, TTL час). */
export function buildContractTypeDictKey(domain: string): string {
    const { DICT } = SALES_FINANCE_CACHE_SECTIONS;
    return `${SALES_FINANCE_CACHE_PREFIX}:${domain}:${DICT}:contract-type`;
}

export function buildHotClientsKey(
    domain: string,
    threshold: SalesHotThreshold,
    assignedIds?: number[],
): string {
    const { HOT } = SALES_FINANCE_CACHE_SECTIONS;
    return `${SALES_FINANCE_CACHE_PREFIX}:${domain}:${HOT}:${threshold}:${buildEmployeesKey(assignedIds)}`;
}

/** SCAN-паттерн для сброса кэша по scope. */
export function buildResetPattern(
    domain: string,
    scope: SalesFinanceCacheScope,
): string {
    const { CLOSED, HOT } = SALES_FINANCE_CACHE_SECTIONS;
    if (scope === 'closed') {
        return `${SALES_FINANCE_CACHE_PREFIX}:${domain}:${CLOSED}:*`;
    }
    if (scope === 'hot') {
        return `${SALES_FINANCE_CACHE_PREFIX}:${domain}:${HOT}:*`;
    }
    return `${SALES_FINANCE_CACHE_PREFIX}:${domain}:*`;
}
