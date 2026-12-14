import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    KpiCallFactRepository,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_DAY_PAUSE_MS,
    DAY_STORE_LOCK_WAIT,
    DAY_STORE_LOG_TAG,
} from '../../constants/day-store.const';
import {
    isClosableDay,
    isTodayThrottled,
    portalToday,
} from '../../lib/day-store-clock.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    DayStoreEmptyReadError,
    isRepeatedEmptyRead,
    isSuspiciousEmptyRead,
    nextEmptyReadMark,
    type DayStoreDayResult,
    type DayStoreSyncOptions,
} from '../../lib/day-store-sync.types';
import { DayStoreLockService } from '../../services/day-store-lock.service';
import { totalCalls } from '../lib/call-hour-rollup.util';
import { DayStoreCallsReader } from '../use-cases/day-store-calls.reader';

/** Что грузим: портал, день, прежнее состояние, часы и флаги. */
interface CallDayTarget {
    portalId: bigint;
    domain: string;
    day: string;
    state: KpiDaySyncState | null;
    now: () => Date;
    force: boolean;
}

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

const SOURCE = KPI_DAY_SYNC_SOURCE.calls;

/**
 * Полная загрузка телефонии дня (kpi_call_facts, source `calls`): все
 * звонки портала за местный день → свёртка по часам → замена строк дня
 * одной транзакцией → строка состояния (syncedAt — момент НАЧАЛА: по нему
 * видно, что день перечитан после своего конца; число строк — звонков за
 * день). Правила те же, что у записей: сегодня — не чаще раза в 5 минут,
 * один замок записи на портал, закрытый день в истории пропускается,
 * звонки пропали при лежащих — ошибка без замены (повтор того же через 12
 * часов принимается, сразу — force). Курсор дочитки не двигает.
 * Битрикс — через `PBXService.init(domain)` один раз на вызов.
 */
@Injectable()
export class DayStoreCallsSyncService {
    private readonly logger = new Logger(DayStoreCallsSyncService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly calls: KpiCallFactRepository,
        private readonly syncs: KpiDaySyncRepository,
        private readonly locks: DayStoreLockService,
    ) {}

    async syncDay(
        domain: string,
        day: string,
        options: DayStoreSyncOptions = {},
    ): Promise<DayStoreDayResult> {
        const [result] = await this.syncDays(domain, [day], options);
        return result;
    }

    /** Загрузить дни по очереди, с паузой между прочитанными днями. */
    async syncDays(
        domain: string,
        days: readonly string[],
        options: DayStoreSyncOptions = {},
    ): Promise<DayStoreDayResult[]> {
        const portalId = await this.portals.requirePortalId(domain);
        const pauseMs = options.pauseMs ?? DAY_STORE_DAY_PAUSE_MS;
        const now = options.now ?? (() => new Date());
        let reader: DayStoreCallsReader | null = null;
        const openReader = async (): Promise<DayStoreCallsReader> => {
            if (reader) return reader;
            const { bitrix } = await this.pbx.init(domain);
            reader = new DayStoreCallsReader(bitrix.api, domain);
            return reader;
        };
        const results: DayStoreDayResult[] = [];
        let readBefore = false;
        for (const day of days) {
            const today = portalToday(domain, now());
            if (day > today) {
                results.push({
                    day,
                    outcome: DAY_STORE_SYNC_OUTCOME.future,
                    rows: 0,
                });
                continue;
            }
            const state = await this.syncs.findDay(portalId, day, SOURCE);
            const skipped = this.skipped(day, today, state, options, now());
            if (skipped) {
                results.push(skipped);
                continue;
            }
            if (readBefore && pauseMs > 0) await sleep(pauseMs);
            readBefore = true;
            results.push(
                await this.loadDay(
                    {
                        portalId,
                        domain,
                        day,
                        state,
                        now,
                        force: options.force === true,
                    },
                    openReader,
                ),
            );
        }
        return results;
    }

    /** Закрытый день истории и сегодня, загруженный меньше 5 минут назад. */
    private skipped(
        day: string,
        today: string,
        state: KpiDaySyncState | null,
        options: DayStoreSyncOptions,
        now: Date,
    ): DayStoreDayResult | null {
        const rows = state?.rowsCount ?? 0;
        if (
            options.skipClosed &&
            state?.status === KPI_DAY_SYNC_STATUS.ok &&
            state.closedAt
        ) {
            return { day, outcome: DAY_STORE_SYNC_OUTCOME.skippedClosed, rows };
        }
        if (
            day === today &&
            isTodayThrottled(state?.attemptedAt ?? null, now)
        ) {
            return { day, outcome: DAY_STORE_SYNC_OUTCOME.throttled, rows };
        }
        return null;
    }

    /** Замок → чтение → защита → замена → состояние; ошибка — в строку дня. */
    private async loadDay(
        target: CallDayTarget,
        openReader: () => Promise<DayStoreCallsReader>,
    ): Promise<DayStoreDayResult> {
        const { portalId, domain, day, state, now } = target;
        const lock = await this.locks.acquire(domain, DAY_STORE_LOCK_WAIT);
        if (!lock) {
            const message = 'замок записи портала занят дольше 5 минут';
            this.logger.error(
                `${DAY_STORE_LOG_TAG} ${domain} ${day} звонки: ${message}`,
            );
            return {
                day,
                outcome: DAY_STORE_SYNC_OUTCOME.locked,
                rows: 0,
                message,
            };
        }
        const startedAt = now();
        let replaced = false;
        try {
            const read = await (await openReader()).readDay(day);
            const rows = read.rows.filter(row => row.day === day);
            const calls = totalCalls(rows);
            await this.guardEmptyRead(target, calls);
            await this.calls.replaceDay(portalId, day, rows, startedAt);
            replaced = true;
            await this.syncs.upsertDay(portalId, day, SOURCE, {
                status: KPI_DAY_SYNC_STATUS.ok,
                rowsCount: calls,
                syncedAt: startedAt,
                closedAt: isClosableDay(day, portalToday(domain, startedAt))
                    ? (state?.closedAt ?? now())
                    : null,
                error: null,
            });
            if (state?.emptyReadMark) {
                await this.syncs.setEmptyReadMark(portalId, day, SOURCE, null);
            }
            this.logger.log(
                `${DAY_STORE_LOG_TAG} ${domain} ${day} звонки: ${calls}, строк часов ${rows.length}` +
                    (read.withoutUser
                        ? `; без сотрудника ${read.withoutUser}`
                        : '') +
                    (read.withoutDate
                        ? `; без времени ${read.withoutDate}`
                        : ''),
            );
            return { day, outcome: DAY_STORE_SYNC_OUTCOME.ok, rows: calls };
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.error(
                `${DAY_STORE_LOG_TAG} ${domain} ${day} звонки: день не загружен — ${message}`,
            );
            await this.syncs
                .upsertDay(portalId, day, SOURCE, {
                    status: KPI_DAY_SYNC_STATUS.error,
                    rowsCount: state?.rowsCount ?? 0,
                    syncedAt: startedAt,
                    error: message,
                })
                .catch(() => undefined);
            if (replaced) {
                // День уже заменён: число звонков — по лежащим строкам.
                await this.calls
                    .countDayCalls(portalId, day)
                    .then(calls =>
                        this.syncs.setRowsCount(portalId, day, SOURCE, calls),
                    )
                    .catch(() => undefined);
            }
            if (error instanceof DayStoreEmptyReadError) {
                await this.syncs
                    .setEmptyReadMark(portalId, day, SOURCE, error.mark)
                    .catch(() => undefined);
            }
            return {
                day,
                outcome: DAY_STORE_SYNC_OUTCOME.error,
                rows: 0,
                message,
            };
        } finally {
            await this.locks.release(lock);
        }
    }

    /** Звонки пропали при лежащих — ошибка дня, строки не трогаются. */
    private async guardEmptyRead(
        target: CallDayTarget,
        read: number,
    ): Promise<void> {
        if (target.force) return;
        const stored = await this.calls.countDayCalls(
            target.portalId,
            target.day,
        );
        if (!isSuspiciousEmptyRead(stored, read)) return;
        const mark = target.state?.emptyReadMark ?? null;
        const now = target.now();
        if (isRepeatedEmptyRead(mark, stored, read, now)) return;
        throw new DayStoreEmptyReadError(
            nextEmptyReadMark(mark, stored, read, now),
        );
    }
}
