import type { Logger } from '@nestjs/common';
import type {
    KpiDaySyncRepository,
    KpiDaySyncSource,
    KpiDayStorePortalResolver,
} from '@lib/kpi-day-store';
import type { DayStoreLockKind } from '../constants/day-store.const';
import type { DayStoreLockService } from '../services/day-store-lock.service';
import type { DayStoreDayResult } from './day-store-sync.types';

/**
 * Типы общего хода дочитки (`DayStoreTopUpRunner`): запуск, строки
 * состояния, шаг источника и зависимости.
 */

/** Один запуск дочитки: портал, сегодняшний день портала, момент попытки. */
export interface DayStoreTopUpRun {
    domain: string;
    portalId: bigint;
    today: string;
    /** Момент попытки — после взятия замка (не до ожидания). */
    startedAt: Date;
    /**
     * Путь отчёта: долгую работу под замком не ждать (занят — «идёт
     * загрузка» без строки ошибки), соседнюю дочитку — не дольше 15 с.
     */
    noLockWait: boolean;
}

/** Строки состояния дочитки: курсор, первый курсор, неудача. */
export interface DayStoreTopUpSources {
    /** Курсор — строки удачных дочиток (момент начала каждой). */
    cursor: KpiDaySyncSource;
    /** Первый курсор — самая ранняя удачная полная загрузка этого источника. */
    first: KpiDaySyncSource;
    /** Неудача и неполная дочитка — отдельной строкой, удачную не затирает. */
    error: KpiDaySyncSource;
}

/** Что делает конкретная дочитка (записи или телефония). */
export interface DayStoreTopUpStep {
    /** Как называть в журнале: «дочитка», «дочитка звонков». */
    title: string;
    /** Вид работы в значении замка: дочитка записей или звонков. */
    lockKind: DayStoreLockKind;
    sources: DayStoreTopUpSources;
    /** Полная загрузка сегодняшнего дня — первый курсор (без нашего замка). */
    fullLoadToday: (
        run: Pick<DayStoreTopUpRun, 'domain' | 'today' | 'noLockWait'>,
        now: () => Date,
    ) => Promise<DayStoreDayResult>;
    /** Чтение и запись под замком от курсора. */
    readAndWrite: (
        run: DayStoreTopUpRun,
        cursor: Date,
    ) => Promise<DayStoreDayResult>;
}

/**
 * Уровень журнала неудачи: сбой — error, неполная дочитка и лимит — warn,
 * нет доступа к источнику (обычное состояние портала) — log.
 */
export type DayStoreTopUpFailLevel = 'error' | 'warn' | 'log';

/** Зависимости хода дочитки (без Битрикса). */
export interface DayStoreTopUpRunnerDeps {
    portals: Pick<KpiDayStorePortalResolver, 'requirePortalId'>;
    syncs: Pick<
        KpiDaySyncRepository,
        'findDay' | 'latestSyncedAt' | 'earliestSyncedAt' | 'upsertDay'
    >;
    locks: Pick<DayStoreLockService, 'acquire' | 'release' | 'holder'>;
    logger: Pick<Logger, 'error' | 'warn' | 'log'>;
}
