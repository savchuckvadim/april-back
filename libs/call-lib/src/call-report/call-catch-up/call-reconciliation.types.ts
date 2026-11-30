import type { CallDurationBreakdown } from './call-catch-up.types';

/**
 * Сверка с телефонией (режим подсчёта догона): по звонкам выбранных
 * сотрудников портала за период — сколько их в телефонии и что с ними у нас.
 * Только чтение: ничего не ставится в очередь и не пишется.
 */

/** Сколько звонков списка у нас в таком состоянии (категории не пересекаются, кроме «разобрано» и «не разговор»). */
export interface CallReconciliationCounts {
    /** Звонков в телефонии. */
    telephony: number;
    /** Распознано: строка расшифровки готова. */
    transcribed: number;
    /** Разобрано: у готовой расшифровки есть действующий глубокий разбор. */
    analyzed: number;
    /** Признано «не разговором о продаже» (тип «нерелевантный»). */
    notSalesTalk: number;
    /** Ждёт: стоит в очереди. */
    queued: number;
    /** Ждёт: расшифровывается сейчас. */
    processing: number;
    /** Ждёт: расшифровка упала, звонок снова возьмёт сканер. */
    error: number;
    /** У нас нет никакой строки по этому звонку. */
    missing: number;
}

/** Виды сущностей, к которым привязано дело звонка. */
export const CALL_MISSING_OWNERS = [
    'deal',
    'lead',
    'contact',
    'company',
    'smart',
    'none',
    'unknown',
] as const;
export type CallMissingOwner = (typeof CALL_MISSING_OWNERS)[number];

/** Звонок телефонии, которого у нас нет. */
export interface CallMissingCall {
    /** Начало звонка, ISO; null — телефония не сообщила. */
    startedAt: string | null;
    durationSec: number;
    /** Сотрудник (id в Битриксе); null — не сообщён. */
    userId: number | null;
    /** К чему привязано дело; unknown — дело не запрашивалось (звонок слишком свежий). */
    owner: CallMissingOwner;
    /** Почему звонка у нас нет, словами. */
    reason: string;
}

/** Сколько звонков без строки показываем списком. */
export const CALL_MISSING_LIST_LIMIT = 200;

/** Итог сверки. */
export interface CallReconciliation {
    total: CallReconciliationCounts;
    byDuration: Record<keyof CallDurationBreakdown, CallReconciliationCounts>;
    /** Звонков без строки всего (список ниже — не больше лимита). */
    missingTotal: number;
    /** Звонки без строки, старые первыми, не больше CALL_MISSING_LIST_LIMIT. */
    missingCalls: CallMissingCall[];
}

/** Пустые счётчики сверки. */
export const emptyReconciliationCounts = (): CallReconciliationCounts => ({
    telephony: 0,
    transcribed: 0,
    analyzed: 0,
    notSalesTalk: 0,
    queued: 0,
    processing: 0,
    error: 0,
    missing: 0,
});
