import type {
    KpiDaySyncSource,
    KpiDaySyncStatus,
} from '../constants/kpi-day-store.const';

/** Итог сверки старого и нового счёта отчёта (kpi_day_sync.check_result). */
export interface KpiDayCheckResult {
    /** Когда сверяли (ISO). */
    checkedAt: string;
    /** Период отчёта YYYY-MM-DD включительно. */
    from: string;
    to: string;
    /** Совпало пар «сотрудник × колонка». */
    matched: number;
    /** Из совпавших — ненулевых (совпадение нулей мало что доказывает). */
    matchedNonZero: number;
    /** Расхождений. */
    mismatched: number;
    /** Пропущено пар (неполная выборка старого отчёта, «К исполнению» без истории). */
    skipped: number;
    /** Пояснения: почему что-то пропущено. */
    notes: string[];
    /** Первые расхождения строками «сотрудник <id> колонка: было → стало» (без имён). */
    sample: string[];
}

/**
 * Отметка срабатывания защиты от пустой выгрузки (хранится в JSON
 * check_result строки дня рядом с итогом сверки): такое же падение не
 * раньше чем через 12 часов после первой отметки принимается — записей
 * действительно не стало. Повтор раньше срока момент отметки не меняет.
 */
export interface KpiDayEmptyReadMark {
    /** Сколько строк лежало. */
    stored: number;
    /** Сколько прочитано. */
    read: number;
    /** Когда сработала ПЕРВЫЙ раз (ISO). */
    at: string;
}

/** Строка состояния дня по источнику. */
export interface KpiDaySyncState {
    /** День YYYY-MM-DD. */
    day: string;
    source: KpiDaySyncSource;
    status: KpiDaySyncStatus;
    rowsCount: number;
    syncedAt: Date | null;
    /** Момент последней попытки (updated_at; нет — syncedAt): по нему троттлинг. */
    attemptedAt: Date | null;
    closedAt: Date | null;
    error: string | null;
    checkResult: KpiDayCheckResult | null;
    /** Прошлое срабатывание защиты от пустой выгрузки; нет — null. */
    emptyReadMark: KpiDayEmptyReadMark | null;
}

/** Что записать в строку состояния дня (источник и день — отдельно). */
export interface KpiDaySyncWrite {
    status: KpiDaySyncStatus;
    rowsCount: number;
    syncedAt: Date;
    /**
     * Момент попытки (updated_at), если он не совпадает с syncedAt: строка
     * `topup` окна на несколько запусков пишется с началом ПЕРВОГО запуска.
     * Не передан — syncedAt.
     */
    attemptedAt?: Date;
    /** Не передано — не трогать; null — снять. */
    closedAt?: Date | null;
    error: string | null;
}
