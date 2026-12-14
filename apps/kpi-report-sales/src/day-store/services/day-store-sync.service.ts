import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    KpiEventFactRepository,
    type KpiDaySyncState,
    type KpiDayWriteResult,
} from '@lib/kpi-day-store';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    DAY_STORE_DAY_PAUSE_MS,
    DAY_STORE_LOCK_WAIT,
    DAY_STORE_LOG_TAG,
} from '../constants/day-store.const';
import {
    isClosableDay,
    isTodayThrottled,
    portalToday,
} from '../lib/day-store-clock.util';
import { resolveDayStoreListFields } from '../lib/day-store-list-fields.util';
import { dayLoadLine } from '../lib/day-store-log.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    DayStoreEmptyReadError,
    isRepeatedEmptyRead,
    isSuspiciousEmptyRead,
    nextEmptyReadMark,
    refreshRowsCounts,
    type DayStoreDayResult,
    type DayStoreSyncOptions,
    type DayStoreSyncOutcome,
} from '../lib/day-store-sync.types';
import { DayStoreDayReader } from '../use-cases/day-store-day.reader';
import { DayStoreLockService } from './day-store-lock.service';

/** Инстанс Битрикса и поля списка на одну загрузку (per-job, не в this). */
interface DayStoreBitrixContext {
    reader: DayStoreDayReader;
}

/** Что грузим: портал, день, его прежнее состояние, часы и флаги. */
interface DayTarget {
    portalId: bigint;
    domain: string;
    day: string;
    state: KpiDaySyncState | null;
    now: () => Date;
    force: boolean;
}

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Полная загрузка дней: прочитать день из Битрикса → записать по разнице →
 * строка состояния (source events, syncedAt — момент НАЧАЛА загрузки: по
 * нему видно, что день перечитан после своего конца). Сегодня — не чаще
 * раза в 5 минут (и после ошибки тоже), один замок записи на портал,
 * total больше предела — ошибка по первой странице, подозрительно пустая
 * выгрузка — ошибка без удаления строк (обход — force). Курсор дочитки
 * полные загрузки не двигают. Ошибка дня не роняет остальные дни.
 * Битрикс — через `PBXService.init(domain)` один раз на вызов, инстанс — в
 * локальной переменной (в this — только PBXService).
 */
@Injectable()
export class DayStoreSyncService {
    private readonly logger = new Logger(DayStoreSyncService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly facts: KpiEventFactRepository,
        private readonly syncs: KpiDaySyncRepository,
        private readonly locks: DayStoreLockService,
    ) {}

    /** Загрузить один день. */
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
        let context: DayStoreBitrixContext | null = null;
        const openContext = async (): Promise<DayStoreBitrixContext> => {
            if (context) return context;
            const { PortalModel, bitrix } = await this.pbx.init(domain);
            context = {
                reader: new DayStoreDayReader(
                    bitrix.api,
                    resolveDayStoreListFields(PortalModel),
                ),
            };
            return context;
        };

        const results: DayStoreDayResult[] = [];
        let readBefore = false;
        for (const day of days) {
            const guard = await this.guard(portalId, domain, day, options, now);
            if (guard.result) {
                results.push(guard.result);
                continue;
            }
            if (readBefore && pauseMs > 0) await sleep(pauseMs);
            readBefore = true;
            const target: DayTarget = {
                portalId,
                domain,
                day,
                state: guard.state,
                now,
                force: options.force === true,
            };
            results.push(await this.loadDay(target, openContext));
        }
        return results;
    }

    /** Нужно ли читать день: будущее, закрытый (история), троттлинг сегодня. */
    private async guard(
        portalId: bigint,
        domain: string,
        day: string,
        options: DayStoreSyncOptions,
        now: () => Date,
    ): Promise<{ result?: DayStoreDayResult; state: KpiDaySyncState | null }> {
        const today = portalToday(domain, now());
        const skip = (outcome: DayStoreSyncOutcome, rows = 0) => ({
            result: { day, outcome, rows },
            state: null,
        });
        if (day > today) return skip(DAY_STORE_SYNC_OUTCOME.future);
        const state = await this.syncs.findDay(
            portalId,
            day,
            KPI_DAY_SYNC_SOURCE.events,
        );
        if (
            options.skipClosed &&
            state?.status === KPI_DAY_SYNC_STATUS.ok &&
            state.closedAt
        ) {
            return skip(DAY_STORE_SYNC_OUTCOME.skippedClosed, state.rowsCount);
        }
        if (day === today && isTodayThrottled(state?.syncedAt ?? null, now())) {
            return skip(DAY_STORE_SYNC_OUTCOME.throttled, state?.rowsCount);
        }
        return { state };
    }

    /** Замок → чтение → защита → запись → состояние; ошибка — в строку дня. */
    private async loadDay(
        target: DayTarget,
        openContext: () => Promise<DayStoreBitrixContext>,
    ): Promise<DayStoreDayResult> {
        const { portalId, domain, day, state, now } = target;
        const lock = await this.locks.acquire(domain, DAY_STORE_LOCK_WAIT);
        if (!lock) {
            const message = 'замок записи портала занят дольше 5 минут';
            this.logger.error(
                `${DAY_STORE_LOG_TAG} ${domain} ${day}: ${message}`,
            );
            return {
                day,
                outcome: DAY_STORE_SYNC_OUTCOME.locked,
                rows: 0,
                message,
            };
        }
        const startedAt = now();
        let written: KpiDayWriteResult | null = null;
        try {
            const { reader } = await openContext();
            const read = await reader.read(day as IsoDate);
            const accepted = await this.guardEmptyRead(
                target,
                read.facts.length,
            );
            written = await this.facts.replaceDay(
                portalId,
                day,
                read.facts,
                startedAt,
            );
            const rows = written.inserted + written.updated + written.unchanged;
            await this.syncs.upsertDay(
                portalId,
                day,
                KPI_DAY_SYNC_SOURCE.events,
                {
                    status: KPI_DAY_SYNC_STATUS.ok,
                    rowsCount: rows,
                    syncedAt: startedAt,
                    closedAt: isClosableDay(day, portalToday(domain, startedAt))
                        ? (state?.closedAt ?? now())
                        : null,
                    error: null,
                },
            );
            await refreshRowsCounts(
                { facts: this.facts, syncs: this.syncs },
                portalId,
                written.changedDays,
                day,
            );
            if (state?.emptyReadMark) {
                await this.syncs.setEmptyReadMark(
                    portalId,
                    day,
                    KPI_DAY_SYNC_SOURCE.events,
                    null,
                );
            }
            this.logger.log(dayLoadLine(domain, day, read, written, accepted));
            return { day, outcome: DAY_STORE_SYNC_OUTCOME.ok, rows };
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.error(
                `${DAY_STORE_LOG_TAG} ${domain} ${day}: день не загружен — ${message}`,
            );
            await this.syncs
                .upsertDay(portalId, day, KPI_DAY_SYNC_SOURCE.events, {
                    status: KPI_DAY_SYNC_STATUS.error,
                    rowsCount: state?.rowsCount ?? 0,
                    syncedAt: startedAt,
                    error: message,
                })
                .catch(() => undefined);
            if (written) {
                // День уже записан: число строк — его и дней, откуда уехали строки.
                await refreshRowsCounts(
                    { facts: this.facts, syncs: this.syncs },
                    portalId,
                    [...new Set([day, ...written.changedDays])],
                ).catch(() => undefined);
            }
            if (error instanceof DayStoreEmptyReadError) {
                await this.syncs
                    .setEmptyReadMark(
                        portalId,
                        day,
                        KPI_DAY_SYNC_SOURCE.events,
                        error.mark,
                    )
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

    /**
     * Защита от пустой выгрузки: ошибка дня, строки не трогаются. Принять —
     * force или то же падение не раньше чем через 12 часов после первой
     * отметки (true).
     */
    private async guardEmptyRead(
        target: DayTarget,
        read: number,
    ): Promise<boolean> {
        if (target.force) return false;
        const stored = await this.facts.countDay(target.portalId, target.day);
        if (!isSuspiciousEmptyRead(stored, read)) return false;
        const mark = target.state?.emptyReadMark ?? null;
        const now = target.now();
        if (isRepeatedEmptyRead(mark, stored, read, now)) return true;
        throw new DayStoreEmptyReadError(
            nextEmptyReadMark(mark, stored, read, now),
        );
    }
}
