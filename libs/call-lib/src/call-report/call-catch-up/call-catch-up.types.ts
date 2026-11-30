import type { CallOperationState } from './call-operation.types';
import type { CallReconciliation } from './call-reconciliation.types';

/**
 * Догон звонков за период из админки: подсчёт (ничего не ставит и не пишет)
 * и запуск (ставит в очередь не больше заданного числа звонков). Контракт
 * админки и воркера event-sales.
 */

/** Режимы догона: подсчёт и запуск. */
export const CALL_CATCH_UP_MODES = ['count', 'run'] as const;
export type CallCatchUpMode = (typeof CALL_CATCH_UP_MODES)[number];

/** Сколько звонков можно поставить за один запуск: нижняя и верхняя граница. */
export const CALL_CATCH_UP_MAX_CALLS = { min: 1, max: 500 } as const;

/** Глубина, не дальше которой можно просить период, суток (решение владельца 30.11.2026). */
export const CALL_CATCH_UP_MAX_DAYS_BACK = 62;

/** Данные задания догона. Даты — календарные дни по Москве, YYYY-MM-DD. */
export interface CallCatchUpJobData {
    operationId: string;
    domain: string;
    mode: CallCatchUpMode;
    dateFrom: string;
    dateTo: string;
    /** Только для запуска: сколько звонков поставить, не больше. */
    maxCalls?: number;
    /**
     * Только для запуска: создавать карточки «AI-анализ звонков» и записи в
     * таймлайне сделок. По умолчанию нет — при догоне разбор пишется только
     * в базу, у него нет ссылки на карточку.
     */
    createSmartItem?: boolean;
    requestedBy?: string;
}

/**
 * Раскладка звонков по длительности: до 3 минут, от 3 до 10, от 10 до 25,
 * от 25 минут. Граница — нижняя включительно (ровно 3 минуты — во второй).
 */
export interface CallDurationBreakdown {
    upTo3Min: number;
    from3to10Min: number;
    from10to25Min: number;
    from25Min: number;
}

/** Итог догона. В режиме подсчёта `enqueued` всегда 0. */
export interface CallCatchUpResult {
    mode: CallCatchUpMode;
    dateFrom: string;
    dateTo: string;
    /** Звонков телефонии за период по правилам портала. */
    found: number;
    /** Уже обработаны или заняты (в очереди, в работе, остановлены заглушкой). */
    alreadyProcessed: number;
    /** Возьмутся в разбор (подсчёт) или взяты (запуск). */
    willTake: number;
    /** Из них звонков, чьё дело не у сделки и не у лида (контакт, компания, смарт-процесс). */
    takenByClientCard: number;
    /** Из них звонков, для которых нашлась сделка (разбор привязан к ней). */
    resolvedDeal: number;
    /** Дело не у сделки и не у лида, а настройка «брать все звонки» выключена. */
    skippedNonDeal: number;
    /** У дела звонка нет записи. */
    skippedNoAudio: number;
    /** Звонок закончился слишком недавно. */
    skippedTooFresh: number;
    /** Звонок не из отдела продаж или вне списка сотрудников портала. */
    skippedNotSales: number;
    /** Поставлено в очередь (запуск); в подсчёте 0. */
    enqueued: number;
    /** «Возьмётся» по длительности звонка. */
    willTakeByDuration: CallDurationBreakdown;
    /** Выборка телефонии неполная: часть звонков не увидена. */
    truncated: boolean;
    /** Сверка с телефонией — только у подсчёта; у запуска null. */
    reconciliation: CallReconciliation | null;
}

export type CallCatchUpState = CallOperationState<CallCatchUpResult>;

/** Пустая раскладка по длительности. */
export const emptyDurationBreakdown = (): CallDurationBreakdown => ({
    upTo3Min: 0,
    from3to10Min: 0,
    from10to25Min: 0,
    from25Min: 0,
});
