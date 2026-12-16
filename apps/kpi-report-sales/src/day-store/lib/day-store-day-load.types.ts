import type { Logger } from '@nestjs/common';
import type {
    KpiDaySyncRepository,
    KpiDaySyncSource,
    KpiDaySyncState,
    KpiDayStorePortalResolver,
} from '@lib/kpi-day-store';
import type { DayStoreLockKind } from '../constants/day-store.const';
import type { DayStoreLockService } from '../services/day-store-lock.service';

/**
 * Типы общего хода полной загрузки дней (`DayStoreDayLoadRunner`): цель,
 * итог, источник дня и зависимости.
 */

/** Что грузим: портал, день, прежнее состояние, часы, флаги и момент начала. */
export interface DayLoadTarget {
    portalId: bigint;
    domain: string;
    day: string;
    state: KpiDaySyncState | null;
    now: () => Date;
    force: boolean;
    startedAt: Date;
    /** День уже прошёл (по поясу портала). */
    past: boolean;
    /** Путь отчёта: замок не ждать (см. `DayStoreSyncOptions.noLockWait`). */
    noLockWait: boolean;
    /** Вид работы в значении замка (см. `DayStoreSyncOptions.lockKind`). */
    lockKind: DayStoreLockKind;
}

/** Итог чтения и записи дня: строк, строка журнала, что сделать после «ok». */
export interface DayLoadOutcome {
    rows: number;
    line: string;
    after?: () => Promise<void>;
}

/** Источник дня (записи или телефония): чтение, защита, запись. */
export interface DayLoadStrategy<C> {
    source: KpiDaySyncSource;
    /** Как называть в журнале: '' (записи) или ' звонки'. */
    title: string;
    /** Битрикс — один раз на вызов, лениво. */
    openContext: () => Promise<C>;
    /**
     * Прочитать, проверить и записать день. `written` — запись уже
     * зафиксирована: передаётся пересчёт числа строк на случай сбоя дальше.
     */
    load: (
        context: C,
        target: DayLoadTarget,
        written: (recount: () => Promise<void>) => void,
    ) => Promise<DayLoadOutcome>;
}

export interface DayLoadRunnerDeps {
    portals: Pick<KpiDayStorePortalResolver, 'requirePortalId'>;
    syncs: Pick<
        KpiDaySyncRepository,
        'findDay' | 'upsertDay' | 'setEmptyReadMark'
    >;
    locks: Pick<DayStoreLockService, 'acquire' | 'release'>;
    logger: Pick<Logger, 'log' | 'warn' | 'error'>;
}
