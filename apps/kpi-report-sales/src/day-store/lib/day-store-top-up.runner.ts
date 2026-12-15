import type { Logger } from '@nestjs/common';
import {
    KPI_DAY_SYNC_STATUS,
    type KpiDaySyncRepository,
    type KpiDaySyncSource,
    type KpiDayStorePortalResolver,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_BUSY_REASON,
    DAY_STORE_LOCK_NO_WAIT,
    DAY_STORE_LOCK_WAIT,
    DAY_STORE_LOG_TAG,
} from '../constants/day-store.const';
import type { DayStoreLockService } from '../services/day-store-lock.service';
import {
    DAY_STORE_BITRIX_FAILURE,
    classifyBitrixFailure,
} from './day-store-bitrix-limit.util';
import { isTodayThrottled, portalToday } from './day-store-clock.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from './day-store-sync.types';

/** Один запуск дочитки: портал, сегодняшний день портала, момент попытки. */
export interface DayStoreTopUpRun {
    domain: string;
    portalId: bigint;
    today: string;
    /** Момент попытки — после взятия замка (не до ожидания). */
    startedAt: Date;
    /** Путь отчёта: замок не ждать, занят — «идёт загрузка» без строки ошибки. */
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

/** Исходы первой загрузки, которые не сбой (лимит Битрикса, нет доступа). */
const SOFT_OUTCOMES: ReadonlySet<string> = new Set([
    DAY_STORE_SYNC_OUTCOME.deferred,
    DAY_STORE_SYNC_OUTCOME.unavailable,
]);

/** Уровень журнала неудачной первой загрузки по её исходу. */
const levelOf = (outcome: string): DayStoreTopUpFailLevel => {
    if (outcome === DAY_STORE_SYNC_OUTCOME.unavailable) return 'log';
    return SOFT_OUTCOMES.has(outcome) ? 'warn' : 'error';
};

/** Замок занят, путь отчёта: идёт загрузка — без ожидания и строки ошибки. */
const busy = (today: string): DayStoreDayResult => ({
    day: today,
    outcome: DAY_STORE_SYNC_OUTCOME.busy,
    rows: 0,
    message: DAY_STORE_BUSY_REASON,
});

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
    locks: Pick<DayStoreLockService, 'acquire' | 'release'>;
    logger: Pick<Logger, 'error' | 'warn' | 'log'>;
}

/**
 * Общий ход дочитки записей и телефонии: попытка — не чаще раза в 5 минут
 * (по моменту попытки), замок записи портала, курсор — ПОСЛЕ взятия замка
 * (его не сдвинет другой писатель между чтением и записью), первый курсор —
 * полная загрузка сегодня (вне замка: она берёт его сама). Неудача, в том
 * числе неудачной первой загрузки, — строка ошибки, удачная не затирается.
 * Не @Injectable: живёт внутри сервиса дочитки.
 */
export class DayStoreTopUpRunner {
    constructor(private readonly deps: DayStoreTopUpRunnerDeps) {}

    async run(
        domain: string,
        step: DayStoreTopUpStep,
        now: () => Date,
        noLockWait = false,
    ): Promise<DayStoreDayResult> {
        const { portals, syncs, locks } = this.deps;
        const portalId = await portals.requirePortalId(domain);
        const today = portalToday(domain, now());
        if (await this.throttled(step, portalId, today, now())) {
            return {
                day: today,
                outcome: DAY_STORE_SYNC_OUTCOME.throttled,
                rows: 0,
            };
        }
        const lock = await locks.acquire(
            domain,
            noLockWait ? DAY_STORE_LOCK_NO_WAIT : DAY_STORE_LOCK_WAIT,
        );
        const run: DayStoreTopUpRun = {
            domain,
            portalId,
            today,
            startedAt: now(),
            noLockWait,
        };
        if (!lock && noLockWait) return busy(today);
        if (!lock)
            return this.fail(
                step,
                run,
                'замок записи портала занят дольше 5 минут',
            );
        try {
            const cursor =
                (await syncs.latestSyncedAt(portalId, step.sources.cursor)) ??
                (await syncs.earliestSyncedAt(portalId, step.sources.first));
            if (cursor !== null) return await step.readAndWrite(run, cursor);
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            // Лимит Битрикса и «нет доступа» — не сбой: warn, без тревоги.
            const kind = classifyBitrixFailure(error);
            if (!kind) return await this.fail(step, run, message);
            const failed = await this.fail(
                step,
                run,
                `${kind} — ${message}`,
                kind === DAY_STORE_BITRIX_FAILURE.retryLater ? 'warn' : 'log',
            );
            return {
                ...failed,
                outcome:
                    kind === DAY_STORE_BITRIX_FAILURE.retryLater
                        ? DAY_STORE_SYNC_OUTCOME.deferred
                        : DAY_STORE_SYNC_OUTCOME.unavailable,
            };
        } finally {
            await locks.release(lock);
        }
        return this.initialize(step, run, now);
    }

    /** Неудача: журнал и строка ошибки дочитки (удачную строку не трогаем). */
    async fail(
        step: DayStoreTopUpStep,
        run: DayStoreTopUpRun,
        message: string,
        level: DayStoreTopUpFailLevel = 'error',
    ): Promise<DayStoreDayResult> {
        this.deps.logger[level](
            `${DAY_STORE_LOG_TAG} ${run.domain} ${step.title}: ${message}`,
        );
        await this.deps.syncs
            .upsertDay(run.portalId, run.today, step.sources.error, {
                status: KPI_DAY_SYNC_STATUS.error,
                rowsCount: 0,
                syncedAt: run.startedAt,
                error: message,
            })
            .catch(() => undefined);
        return {
            day: run.today,
            outcome: DAY_STORE_SYNC_OUTCOME.error,
            rows: 0,
            message,
        };
    }

    /** Попытка за сегодня (удачная или нет) была меньше 5 минут назад. */
    private async throttled(
        step: DayStoreTopUpStep,
        portalId: bigint,
        today: string,
        now: Date,
    ): Promise<boolean> {
        const attempts = await Promise.all([
            this.deps.syncs.findDay(portalId, today, step.sources.cursor),
            this.deps.syncs.findDay(portalId, today, step.sources.error),
        ]);
        return attempts.some(state =>
            isTodayThrottled(state?.attemptedAt ?? null, now),
        );
    }

    /**
     * Курсора нет: полная загрузка сегодня, её начало — первый курсор. Не
     * удалось (ошибка, занято, недавно пробовали) — строка ошибки дочитки.
     */
    private async initialize(
        step: DayStoreTopUpStep,
        run: DayStoreTopUpRun,
        now: () => Date,
    ): Promise<DayStoreDayResult> {
        const startedAt = now();
        const result = await step.fullLoadToday(run, now);
        // Замок занят (путь отчёта) — идёт загрузка, не сбой.
        if (result.outcome === DAY_STORE_SYNC_OUTCOME.busy) return result;
        if (result.outcome !== DAY_STORE_SYNC_OUTCOME.ok) {
            const reason = result.message ? ` (${result.message})` : '';
            // Лимит Битрикса и «нет доступа» — не сбой: свой исход, warn.
            const soft = SOFT_OUTCOMES.has(result.outcome);
            const failed = await this.fail(
                step,
                { ...run, startedAt },
                `первый курсор не заведён: полная загрузка дня — ${result.outcome}${reason}`,
                levelOf(result.outcome),
            );
            return soft
                ? { ...failed, outcome: result.outcome }
                : { ...result, ...failed };
        }
        await this.deps.syncs.upsertDay(
            run.portalId,
            run.today,
            step.sources.cursor,
            {
                status: KPI_DAY_SYNC_STATUS.ok,
                rowsCount: result.rows,
                syncedAt: startedAt,
                error: null,
            },
        );
        return { ...result, outcome: DAY_STORE_SYNC_OUTCOME.fullLoad };
    }
}
