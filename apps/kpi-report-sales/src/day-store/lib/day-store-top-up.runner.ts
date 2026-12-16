import { KPI_DAY_SYNC_STATUS } from '@lib/kpi-day-store';
import {
    DAY_STORE_BUSY_REASON,
    DAY_STORE_LOCK_REPORT_WAIT,
    DAY_STORE_LOCK_WAIT,
    DAY_STORE_LOG_TAG,
} from '../constants/day-store.const';
import {
    DAY_STORE_BITRIX_FAILURE,
    classifyBitrixFailure,
} from './day-store-bitrix-limit.util';
import { isTodayThrottled, portalToday } from './day-store-clock.util';
import { describeLockHolder } from './day-store-lock-value.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from './day-store-sync.types';
import type {
    DayStoreTopUpFailLevel,
    DayStoreTopUpRun,
    DayStoreTopUpRunnerDeps,
    DayStoreTopUpStep,
} from './day-store-top-up.types';

export type {
    DayStoreTopUpFailLevel,
    DayStoreTopUpRun,
    DayStoreTopUpRunnerDeps,
    DayStoreTopUpSources,
    DayStoreTopUpStep,
} from './day-store-top-up.types';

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

/** Попытка за сегодня была меньше 5 минут назад — Битрикс не трогаем. */
const throttledResult = (today: string): DayStoreDayResult => ({
    day: today,
    outcome: DAY_STORE_SYNC_OUTCOME.throttled,
    rows: 0,
});

/**
 * Общий ход дочитки записей и телефонии: попытка — не чаще раза в 5 минут
 * (по моменту попытки), замок записи портала, курсор — ПОСЛЕ взятия замка
 * (его не сдвинет другой писатель между чтением и записью), первый курсор —
 * полная загрузка сегодня (вне замка: она берёт его сама). Неудача, в том
 * числе неудачной первой загрузки, — строка ошибки, удачная не затирается.
 * Путь отчёта ждёт соседнюю дочитку под замком не дольше 15 с и после
 * ожидания ещё раз проверяет попытку: соседка того же источника уже
 * дочитала — второй раз не читаем. Не @Injectable: живёт внутри сервиса
 * дочитки.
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
            return throttledResult(today);
        }
        const lock = await locks.acquire(
            domain,
            step.lockKind,
            noLockWait ? DAY_STORE_LOCK_REPORT_WAIT : DAY_STORE_LOCK_WAIT,
        );
        const run: DayStoreTopUpRun = {
            domain,
            portalId,
            today,
            startedAt: now(),
            noLockWait,
        };
        if (!lock && noLockWait) return this.busy(domain, today, run.startedAt);
        if (!lock)
            return this.fail(
                step,
                run,
                'замок записи портала занят дольше 5 минут',
            );
        try {
            // Путь отчёта мог ждать соседнюю дочитку того же источника: её
            // попытка уже записана — второй раз не читаем.
            if (
                noLockWait &&
                (await this.throttled(step, portalId, today, run.startedAt))
            ) {
                return throttledResult(today);
            }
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

    /**
     * Замок занят, путь отчёта: идёт загрузка — без строки ошибки; кто
     * держит замок и сколько уже — в сообщение (оно уходит в журнал отчёта).
     */
    private async busy(
        domain: string,
        today: string,
        now: Date,
    ): Promise<DayStoreDayResult> {
        const holder = await this.deps.locks.holder(domain).catch(() => null);
        return {
            day: today,
            outcome: DAY_STORE_SYNC_OUTCOME.busy,
            rows: 0,
            message: holder
                ? `${DAY_STORE_BUSY_REASON} (${describeLockHolder(holder, now)})`
                : DAY_STORE_BUSY_REASON,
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
