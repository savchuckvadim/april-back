import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    KpiCallFactRepository,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
} from '@lib/kpi-day-store';
import { DAY_STORE_LOG_TAG } from '../../constants/day-store.const';
import {
    DayStoreDayLoadRunner,
    type DayLoadOutcome,
    type DayLoadStrategy,
    type DayLoadTarget,
} from '../../lib/day-store-day-load.runner';
import {
    DAY_STORE_SYNC_OUTCOME,
    guardEmptyRead,
    type DayStoreDayResult,
    type DayStoreSyncOptions,
} from '../../lib/day-store-sync.types';
import { DayStoreLockService } from '../../services/day-store-lock.service';
import { totalCalls } from '../lib/call-hour-rollup.util';
import { DayStoreCallsReader } from '../use-cases/day-store-calls.reader';
import { DayStoreCallsAvailabilityService } from './day-store-calls-availability.service';

const SOURCE = KPI_DAY_SYNC_SOURCE.calls;

/**
 * Полная загрузка телефонии дня (kpi_call_facts, source `calls`): все
 * звонки портала за местный день → свёртка по часам → замена строк дня
 * одной транзакцией → строка состояния (число строк — звонков за день).
 * Звонки пропали при лежащих — ошибка без замены (то же через 12 часов
 * принимается, сразу — force). Общий с записями ход — `DayStoreDayLoadRunner`
 * (нет прав на телефонию — «недоступно», остальные дни не читаются).
 * Сегодняшний день загружен целиком — курсор дочитки звонков (`calls_topup`)
 * ставится на начало загрузки. Битрикс — через `PBXService.init(domain)`.
 */
@Injectable()
export class DayStoreCallsSyncService {
    private readonly logger = new Logger(DayStoreCallsSyncService.name);
    private readonly runner: DayStoreDayLoadRunner;

    constructor(
        private readonly pbx: PBXService,
        portals: KpiDayStorePortalResolver,
        private readonly calls: KpiCallFactRepository,
        private readonly syncs: KpiDaySyncRepository,
        locks: DayStoreLockService,
        private readonly availability: DayStoreCallsAvailabilityService,
    ) {
        this.runner = new DayStoreDayLoadRunner({
            portals,
            syncs,
            locks,
            logger: this.logger,
        });
    }

    async syncDay(
        domain: string,
        day: string,
        options: DayStoreSyncOptions = {},
    ): Promise<DayStoreDayResult> {
        const [result] = await this.syncDays(domain, [day], options);
        return result;
    }

    /**
     * Загрузить дни по очереди, с паузой между прочитанными днями.
     * Телефония недоступна порталу (отметка на сутки) — Битрикс не
     * спрашиваем; новый отказ ставит отметку.
     */
    async syncDays(
        domain: string,
        days: readonly string[],
        options: DayStoreSyncOptions = {},
    ): Promise<DayStoreDayResult[]> {
        if (await this.availability.skipped(domain, 'звонки')) {
            return days.map(day => ({
                day,
                outcome: DAY_STORE_SYNC_OUTCOME.unavailable,
                rows: 0,
            }));
        }
        const strategy: DayLoadStrategy<DayStoreCallsReader> = {
            source: SOURCE,
            title: ' звонки',
            openContext: async () => {
                const { bitrix } = await this.pbx.init(domain);
                return new DayStoreCallsReader(bitrix.api, domain, {
                    waitForLimit: options.waitForLimit === true,
                });
            },
            load: (reader, target, written) =>
                this.loadDay(reader, target, written),
        };
        const results = await this.runner.run(domain, days, options, strategy);
        await this.availability.noteResults(domain, results);
        return results;
    }

    /** Чтение → защита → замена строк дня. */
    private async loadDay(
        reader: DayStoreCallsReader,
        target: DayLoadTarget,
        written: (recount: () => Promise<void>) => void,
    ): Promise<DayLoadOutcome> {
        const { portalId, domain, day } = target;
        const read = await reader.readDay(day, target.past);
        const rows = read.rows.filter(row => row.day === day);
        const calls = totalCalls(rows);
        const outside = totalCalls(read.rows) - calls;
        const stored = await this.calls.countDayCalls(portalId, day);
        guardEmptyRead(target, stored, calls);
        await this.calls.replaceDay(portalId, day, rows, target.startedAt);
        // День уже заменён: при сбое дальше — число звонков по лежащим строкам.
        written(async () =>
            this.syncs.setRowsCount(
                portalId,
                day,
                SOURCE,
                await this.calls.countDayCalls(portalId, day),
            ),
        );
        return {
            rows: calls,
            // Сегодня прочитан целиком — дочитке хватит часов от его начала.
            ...(target.past
                ? {}
                : { after: () => this.moveTopUpCursor(target, calls) }),
            line:
                `${DAY_STORE_LOG_TAG} ${domain} ${day} звонки: ${calls}, строк часов ${rows.length}` +
                (outside ? `; вне дня (отброшено) ${outside}` : '') +
                (read.withoutUser
                    ? `; без сотрудника ${read.withoutUser}`
                    : '') +
                (read.withoutDate ? `; без времени ${read.withoutDate}` : ''),
        };
    }

    /**
     * Курсор дочитки звонков — на начало полной загрузки сегодня. Сбой —
     * warn, не ошибка дня: день уже записан, дочитка просто начнёт раньше.
     */
    private async moveTopUpCursor(
        target: DayLoadTarget,
        calls: number,
    ): Promise<void> {
        await this.syncs
            .upsertDay(
                target.portalId,
                target.day,
                KPI_DAY_SYNC_SOURCE.callsTopup,
                {
                    status: KPI_DAY_SYNC_STATUS.ok,
                    rowsCount: calls,
                    syncedAt: target.startedAt,
                    error: null,
                },
            )
            .catch((error: unknown) =>
                this.logger.warn(
                    `${DAY_STORE_LOG_TAG} ${target.domain} ${target.day} звонки: курсор дочитки не сдвинут — ${error instanceof Error ? error.message : String(error)}`,
                ),
            );
    }
}
