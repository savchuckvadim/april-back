import { KPI_DAY_SYNC_STATUS, type KpiDaySyncState } from '@lib/kpi-day-store';
import {
    DAY_STORE_BUSY_REASON,
    DAY_STORE_DAY_PAUSE_MS,
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOCK_REPORT_WAIT,
    DAY_STORE_LOCK_WAIT,
    DAY_STORE_LOG_TAG,
} from '../constants/day-store.const';
import {
    DAY_STORE_BITRIX_FAILURE,
    classifyBitrixFailure,
} from './day-store-bitrix-limit.util';
import {
    isClosableDay,
    isTodayThrottled,
    portalToday,
} from './day-store-clock.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    DayStoreEmptyReadError,
    type DayStoreDayResult,
    type DayStoreSyncOptions,
    type DayStoreSyncOutcome,
} from './day-store-sync.types';
import type {
    DayLoadRunnerDeps,
    DayLoadStrategy,
    DayLoadTarget,
} from './day-store-day-load.types';

export type {
    DayLoadOutcome,
    DayLoadRunnerDeps,
    DayLoadStrategy,
    DayLoadTarget,
} from './day-store-day-load.types';

/** Исходы, после которых остальные дни вызова не читаются. */
const STOPPERS: ReadonlySet<DayStoreSyncOutcome> = new Set([
    DAY_STORE_SYNC_OUTCOME.deferred,
    DAY_STORE_SYNC_OUTCOME.unavailable,
]);

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Общий ход полной загрузки дней (записи и телефония): дни по очереди с
 * паузой; будущий день не читается, закрытый в истории пропускается,
 * сегодня — не чаще раза в 5 минут (по моменту попытки); замок записи
 * портала; строка состояния (syncedAt — момент НАЧАЛА загрузки); ошибка
 * дня не роняет остальные. Лимит времени Битрикса — «повторить позже»
 * (строку дня не трогаем), нет доступа — «недоступно»: остальные дни
 * вызова не читаются. Не @Injectable: живёт внутри сервиса загрузки.
 */
export class DayStoreDayLoadRunner {
    constructor(private readonly deps: DayLoadRunnerDeps) {}

    async run<C>(
        domain: string,
        days: readonly string[],
        options: DayStoreSyncOptions,
        strategy: DayLoadStrategy<C>,
    ): Promise<DayStoreDayResult[]> {
        const portalId = await this.deps.portals.requirePortalId(domain);
        const pauseMs = options.pauseMs ?? DAY_STORE_DAY_PAUSE_MS;
        const now = options.now ?? (() => new Date());
        let context: C | null = null;
        const contextOf = async (): Promise<C> =>
            (context ??= await strategy.openContext());
        const results: DayStoreDayResult[] = [];
        let stop: DayStoreSyncOutcome | null = null;
        let readBefore = false;
        for (const day of days) {
            if (stop) {
                results.push({ day, outcome: stop, rows: 0 });
                continue;
            }
            const today = portalToday(domain, now());
            const guard = await this.guard(
                portalId,
                day,
                today,
                options,
                now(),
                strategy,
            );
            if ('result' in guard) {
                results.push(guard.result);
                continue;
            }
            if (readBefore && pauseMs > 0) await sleep(pauseMs);
            readBefore = true;
            const result = await this.loadDay(
                {
                    portalId,
                    domain,
                    day,
                    state: guard.state,
                    now,
                    force: options.force === true,
                    startedAt: now(),
                    past: day < today,
                    noLockWait: options.noLockWait === true,
                    lockKind: options.lockKind ?? DAY_STORE_LOCK_KIND.dayLoad,
                },
                strategy,
                contextOf,
            );
            results.push(result);
            if (STOPPERS.has(result.outcome)) stop = result.outcome;
        }
        return results;
    }

    /** Нужно ли читать день: будущее, закрытый (история), троттлинг сегодня. */
    private async guard<C>(
        portalId: bigint,
        day: string,
        today: string,
        options: DayStoreSyncOptions,
        now: Date,
        strategy: DayLoadStrategy<C>,
    ): Promise<
        { result: DayStoreDayResult } | { state: KpiDaySyncState | null }
    > {
        const skip = (outcome: DayStoreSyncOutcome, rows = 0) => ({
            result: { day, outcome, rows },
        });
        if (day > today) return skip(DAY_STORE_SYNC_OUTCOME.future);
        const state = await this.deps.syncs.findDay(
            portalId,
            day,
            strategy.source,
        );
        const rows = state?.rowsCount ?? 0;
        if (
            options.skipClosed &&
            state?.status === KPI_DAY_SYNC_STATUS.ok &&
            state.closedAt
        ) {
            return skip(DAY_STORE_SYNC_OUTCOME.skippedClosed, rows);
        }
        const attemptedAt = state?.attemptedAt ?? state?.syncedAt ?? null;
        if (day === today && isTodayThrottled(attemptedAt, now)) {
            return skip(DAY_STORE_SYNC_OUTCOME.throttled, rows);
        }
        return { state };
    }

    /** Замок → чтение и запись источника → состояние; ошибка — в строку дня. */
    private async loadDay<C>(
        target: DayLoadTarget,
        strategy: DayLoadStrategy<C>,
        contextOf: () => Promise<C>,
    ): Promise<DayStoreDayResult> {
        const { portalId, domain, day, state, now } = target;
        const head = `${DAY_STORE_LOG_TAG} ${domain} ${day}${strategy.title}`;
        const lock = await this.deps.locks.acquire(
            domain,
            target.lockKind,
            target.noLockWait
                ? DAY_STORE_LOCK_REPORT_WAIT
                : DAY_STORE_LOCK_WAIT,
        );
        if (!lock && target.noLockWait) {
            this.deps.logger.log(
                `${head}: не читаем — ${DAY_STORE_BUSY_REASON}`,
            );
            return { day, outcome: DAY_STORE_SYNC_OUTCOME.busy, rows: 0 };
        }
        if (!lock) {
            const message = 'замок записи портала занят дольше 5 минут';
            this.deps.logger.error(`${head}: ${message}`);
            return {
                day,
                outcome: DAY_STORE_SYNC_OUTCOME.locked,
                rows: 0,
                message,
            };
        }
        let recount: (() => Promise<void>) | null = null;
        try {
            const outcome = await strategy.load(
                await contextOf(),
                target,
                fn => {
                    recount = fn;
                },
            );
            await this.deps.syncs.upsertDay(portalId, day, strategy.source, {
                status: KPI_DAY_SYNC_STATUS.ok,
                rowsCount: outcome.rows,
                syncedAt: target.startedAt,
                closedAt: isClosableDay(
                    day,
                    portalToday(domain, target.startedAt),
                )
                    ? (state?.closedAt ?? now())
                    : null,
                error: null,
            });
            await outcome.after?.();
            if (state?.emptyReadMark) {
                await this.deps.syncs.setEmptyReadMark(
                    portalId,
                    day,
                    strategy.source,
                    null,
                );
            }
            this.deps.logger.log(outcome.line);
            return {
                day,
                outcome: DAY_STORE_SYNC_OUTCOME.ok,
                rows: outcome.rows,
            };
        } catch (error) {
            return await this.failure(target, strategy, head, error, recount);
        } finally {
            await this.deps.locks.release(lock);
        }
    }

    /**
     * Сбой дня: лимит Битрикса — «повторить позже», нет доступа —
     * «недоступно» (строку дня не трогаем, без тревоги); иначе — строка
     * ошибки, пересчёт строк записанного и отметка пустой выгрузки.
     */
    private async failure<C>(
        target: DayLoadTarget,
        strategy: DayLoadStrategy<C>,
        head: string,
        error: unknown,
        recount: (() => Promise<void>) | null,
    ): Promise<DayStoreDayResult> {
        const { portalId, day, state } = target;
        const message = error instanceof Error ? error.message : String(error);
        const kind = classifyBitrixFailure(error);
        if (kind) {
            // Нет доступа — обычное состояние портала: без warn на каждый день.
            const level =
                kind === DAY_STORE_BITRIX_FAILURE.retryLater ? 'warn' : 'log';
            this.deps.logger[level](
                `${head}: не загружен, ${kind} — ${message}`,
            );
            return {
                day,
                outcome:
                    kind === DAY_STORE_BITRIX_FAILURE.retryLater
                        ? DAY_STORE_SYNC_OUTCOME.deferred
                        : DAY_STORE_SYNC_OUTCOME.unavailable,
                rows: 0,
                message,
            };
        }
        this.deps.logger.error(`${head}: день не загружен — ${message}`);
        await this.deps.syncs
            .upsertDay(portalId, day, strategy.source, {
                status: KPI_DAY_SYNC_STATUS.error,
                rowsCount: state?.rowsCount ?? 0,
                syncedAt: target.startedAt,
                error: message,
            })
            .catch(() => undefined);
        if (recount) await recount().catch(() => undefined);
        if (error instanceof DayStoreEmptyReadError) {
            await this.deps.syncs
                .setEmptyReadMark(portalId, day, strategy.source, error.mark)
                .catch(() => undefined);
        }
        return { day, outcome: DAY_STORE_SYNC_OUTCOME.error, rows: 0, message };
    }
}
