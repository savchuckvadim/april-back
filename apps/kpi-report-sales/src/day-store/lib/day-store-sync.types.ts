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
} from '../constants/day-store.const';
import { portalDayOf } from './day-store-clock.util';

/** Чем кончилась загрузка дня или дочитка. */
export const DAY_STORE_SYNC_OUTCOME = {
    ok: 'ok',
    error: 'error',
    /** Попытка за сегодня была меньше 5 минут назад. */
    throttled: 'throttled',
    /** Портал пишет другой воркер дольше ожидания (5 минут) — сбой. */
    locked: 'locked',
    /** История: день закрыт и загружен без ошибки. */
    skippedClosed: 'skipped-closed',
    /** День позже сегодняшнего дня портала — записей ещё нет. */
    future: 'future',
    /** Дочитка: курсора нет — сделана полная загрузка сегодняшнего дня. */
    fullLoad: 'full-load',
    /** Дочитка: порции кончились, остальное — в следующий запуск. */
    partial: 'partial',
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

/** Подозрительно пустая выгрузка — ошибка дня (отметка пишется в строку дня). */
export class DayStoreEmptyReadError extends Error {
    constructor(
        readonly stored: number,
        readonly read: number,
    ) {
        super(
            `подозрительно пустая выгрузка: прочитано ${read}, лежит ${stored} — ` +
                'строки не тронуты (повтор того же падения в другую ночь будет ' +
                'принят; сразу — перечитка с force)',
        );
        this.name = 'DayStoreEmptyReadError';
    }
}

/**
 * То же падение второй раз подряд в другую ночь — принять: записей
 * действительно не стало. «То же» — те же числа лежащего и прочитанного.
 */
export function isRepeatedEmptyRead(
    mark: KpiDayEmptyReadMark | null,
    stored: number,
    read: number,
    domain: string,
    now: Date,
): boolean {
    return (
        mark !== null &&
        mark.stored === stored &&
        mark.read === read &&
        portalDayOf(domain, new Date(mark.at)) < portalDayOf(domain, now)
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
