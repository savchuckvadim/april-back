/**
 * Итоги загрузок хранилища — общие для полной загрузки дня, дочитки и
 * ночной задачи; плюс правила, которые им общие (защита от пустой
 * выгрузки, пересчёт числа строк дней).
 */
import {
    KPI_DAY_SYNC_SOURCE,
    type KpiDayEmptyReadMark,
    type KpiDaySyncRepository,
    type KpiEventFactRepository,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_EMPTY_READ_MIN_SHARE,
    DAY_STORE_EMPTY_READ_MIN_STORED,
    DAY_STORE_EMPTY_READ_REPEAT_AFTER_MS,
    type DayStoreLockKind,
} from '../constants/day-store.const';

/** Чем кончилась загрузка дня или дочитка. */
export const DAY_STORE_SYNC_OUTCOME = {
    ok: 'ok',
    error: 'error',
    /** Попытка за сегодня была меньше 5 минут назад. */
    throttled: 'throttled',
    /** Портал пишет другой воркер дольше ожидания (5 минут) — сбой. */
    locked: 'locked',
    /** Путь отчёта: замок записи занят (идёт загрузка) — без ожидания, не сбой. */
    busy: 'busy',
    /** История: день закрыт и загружен без ошибки. */
    skippedClosed: 'skipped-closed',
    /** День позже сегодняшнего дня портала — записей ещё нет. */
    future: 'future',
    /** Дочитка: курсора нет — сделана полная загрузка сегодняшнего дня. */
    fullLoad: 'full-load',
    /**
     * Дочитка: порции кончились (остальное — в следующий запуск) или
     * позиция правок не снята — курсор не сдвинут.
     */
    partial: 'partial',
    /** Лимит времени Битрикса (OPERATION_TIME_LIMIT) — повторить позже, не сбой. */
    deferred: 'deferred',
    /** Источник недоступен порталу (нет прав или тарифа на телефонию) — не сбой. */
    unavailable: 'unavailable',
} as const;
export type DayStoreSyncOutcome =
    (typeof DAY_STORE_SYNC_OUTCOME)[keyof typeof DAY_STORE_SYNC_OUTCOME];

export interface DayStoreDayResult {
    day: string;
    outcome: DayStoreSyncOutcome;
    rows: number;
    message?: string;
}

export interface DayStoreSyncOptions {
    /** История: закрытые дни, загруженные без ошибки, пропускаются. */
    skipClosed?: boolean;
    /** Ручная перечитка: писать и подозрительно пустую выгрузку. */
    force?: boolean;
    /** Пауза между прочитанными днями, мс. */
    pauseMs?: number;
    /** Фоновая загрузка: ждать сброса окна лимита Битрикса (до 10 минут). */
    waitForLimit?: boolean;
    /**
     * Путь отчёта: замок записи портала не ждать — занят, значит идёт
     * загрузка: исход «занято» без строки ошибки (ждут только фоновые).
     * Исключение — соседняя дочитка: её ждём не дольше 15 с.
     */
    noLockWait?: boolean;
    /**
     * Вид работы в значении замка (история, перечитка, ночь); не задан —
     * «загрузка дня».
     */
    lockKind?: DayStoreLockKind;
    /** Часы (тесты). */
    now?: () => Date;
}

/**
 * Подозрительно пустая выгрузка полной загрузки дня: прочитано 0 при
 * лежащих строках или резкое падение (лежит ≥ 20, прочитано < 10 %) —
 * скорее сбой Битрикса, чем удаление записей.
 */
export function isSuspiciousEmptyRead(stored: number, read: number): boolean {
    if (stored > 0 && read === 0) return true;
    return (
        stored >= DAY_STORE_EMPTY_READ_MIN_STORED &&
        read < stored * DAY_STORE_EMPTY_READ_MIN_SHARE
    );
}

/** То же падение: те же числа лежащего и прочитанного. */
const isSameEmptyRead = (
    mark: KpiDayEmptyReadMark | null,
    stored: number,
    read: number,
): mark is KpiDayEmptyReadMark =>
    mark !== null && mark.stored === stored && mark.read === read;

/**
 * Отметка срабатывания: то же падение повторно — момент ПЕРВОЙ отметки
 * сохраняется (повторы не отодвигают 12 часов), другое — новая отметка.
 */
export function nextEmptyReadMark(
    mark: KpiDayEmptyReadMark | null,
    stored: number,
    read: number,
    now: Date,
): KpiDayEmptyReadMark {
    return isSameEmptyRead(mark, stored, read)
        ? mark
        : { stored, read, at: now.toISOString() };
}

/** Подозрительно пустая выгрузка — ошибка дня (отметка пишется в строку дня). */
export class DayStoreEmptyReadError extends Error {
    constructor(readonly mark: KpiDayEmptyReadMark) {
        super(
            `подозрительно пустая выгрузка: прочитано ${mark.read}, лежит ${mark.stored} — ` +
                'строки не тронуты (то же падение не раньше чем через 12 часов ' +
                'после первой отметки будет принято; сразу — перечитка с force)',
        );
        this.name = 'DayStoreEmptyReadError';
    }
}

/**
 * То же падение не раньше чем через 12 часов после первой отметки —
 * принять: записей действительно не стало.
 */
export function isRepeatedEmptyRead(
    mark: KpiDayEmptyReadMark | null,
    stored: number,
    read: number,
    now: Date,
): boolean {
    return (
        isSameEmptyRead(mark, stored, read) &&
        now.getTime() - new Date(mark.at).getTime() >=
            DAY_STORE_EMPTY_READ_REPEAT_AFTER_MS
    );
}

/**
 * Защита полной загрузки от пустой выгрузки: подозрительно мало при
 * лежащих строках — ошибка дня (с отметкой первого раза); то же падение
 * через 12 часов — принять (true). force или ничего подозрительного — false.
 */
export function guardEmptyRead(
    target: {
        force: boolean;
        state: { emptyReadMark: KpiDayEmptyReadMark | null } | null;
        now: () => Date;
    },
    stored: number,
    read: number,
): boolean {
    if (target.force || !isSuspiciousEmptyRead(stored, read)) return false;
    const mark = target.state?.emptyReadMark ?? null;
    const now = target.now();
    if (isRepeatedEmptyRead(mark, stored, read, now)) return true;
    throw new DayStoreEmptyReadError(
        nextEmptyReadMark(mark, stored, read, now),
    );
}

/** Пересчитать число строк у дней, где поменялся состав (кроме `except`). */
export async function refreshRowsCounts(
    repos: {
        facts: Pick<KpiEventFactRepository, 'countDay'>;
        syncs: Pick<KpiDaySyncRepository, 'setRowsCount'>;
    },
    portalId: bigint,
    days: readonly string[],
    except?: string,
): Promise<void> {
    for (const day of days) {
        if (day === except) continue;
        await repos.syncs.setRowsCount(
            portalId,
            day,
            KPI_DAY_SYNC_SOURCE.events,
            await repos.facts.countDay(portalId, day),
        );
    }
}
