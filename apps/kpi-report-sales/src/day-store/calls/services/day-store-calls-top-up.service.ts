import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    KpiCallFactRepository,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOG_TAG,
} from '../../constants/day-store.const';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
    type DayStoreSyncOptions,
} from '../../lib/day-store-sync.types';
import {
    DayStoreTopUpRunner,
    type DayStoreTopUpRun,
    type DayStoreTopUpStep,
} from '../../lib/day-store-top-up.runner';
import { portalToday } from '../../lib/day-store-clock.util';
import { DayStoreLockService } from '../../services/day-store-lock.service';
import { totalCalls } from '../lib/call-hour-rollup.util';
import {
    callsByHour,
    callsTopUpMark,
    shrunkHours,
} from '../lib/call-top-up-window.util';
import { DayStoreCallsReader } from '../use-cases/day-store-calls.reader';
import { DayStoreCallsAvailabilityService } from './day-store-calls-availability.service';
import { DayStoreCallsSyncService } from './day-store-calls-sync.service';

/**
 * Дочитка телефонии (вместо перечитки сегодняшнего дня): часы от
 * `floor(курсор − 2 ч)`, но не раньше начала сегодняшнего местного дня
 * (прошлые дни перечитывает ночь), и до сейчас читаются заново и
 * заменяются целиком; прошедший час не может уменьшиться — звонок попадает в статистику после
 * окончания, запас ловит закончившиеся позже. Курсор — строки kpi_day_sync
 * `calls_topup` (момент начала каждой удачной дочитки); первый курсор —
 * начало самой ранней полной загрузки телефонии; их нет — полная загрузка
 * сегодня. Статус `ok` дням дочитка не ставит, только пересчитывает число
 * звонков у загруженных дней. Неудача — строка `calls_topup_error`. Ход
 * (троттлинг, замок, курсор после замка) — общий с записями
 * (`DayStoreTopUpRunner`).
 */
@Injectable()
export class DayStoreCallsTopUpService {
    private readonly logger = new Logger(DayStoreCallsTopUpService.name);
    private readonly runner: DayStoreTopUpRunner;
    private readonly step: DayStoreTopUpStep;

    constructor(
        private readonly pbx: PBXService,
        portals: KpiDayStorePortalResolver,
        private readonly calls: KpiCallFactRepository,
        private readonly syncs: KpiDaySyncRepository,
        locks: DayStoreLockService,
        daySync: DayStoreCallsSyncService,
        private readonly availability: DayStoreCallsAvailabilityService,
    ) {
        this.runner = new DayStoreTopUpRunner({
            portals,
            syncs,
            locks,
            logger: this.logger,
        });
        this.step = {
            title: 'дочитка звонков',
            lockKind: DAY_STORE_LOCK_KIND.callsTopUp,
            sources: {
                cursor: KPI_DAY_SYNC_SOURCE.callsTopup,
                first: KPI_DAY_SYNC_SOURCE.calls,
                error: KPI_DAY_SYNC_SOURCE.callsTopupError,
            },
            fullLoadToday: (run, now) =>
                daySync.syncDay(run.domain, run.today, {
                    now,
                    noLockWait: run.noLockWait,
                }),
            readAndWrite: (run, cursor) => this.readAndReplace(run, cursor),
        };
    }

    /**
     * Дочитать телефонию портала (часы от курсора минус 2 часа). Телефония
     * недоступна порталу (отметка на сутки) — Битрикс не спрашиваем.
     */
    async topUp(
        domain: string,
        options: Pick<DayStoreSyncOptions, 'now' | 'noLockWait'> = {},
    ): Promise<DayStoreDayResult> {
        const now = options.now ?? (() => new Date());
        if (await this.availability.skipped(domain, this.step.title)) {
            return {
                day: portalToday(domain, now()),
                outcome: DAY_STORE_SYNC_OUTCOME.unavailable,
                rows: 0,
            };
        }
        const result = await this.runner.run(
            domain,
            this.step,
            now,
            options.noLockWait === true,
        );
        await this.availability.noteResults(domain, [result]);
        return result;
    }

    /**
     * Часы от отметки (не раньше начала сегодняшнего дня) — заново из
     * Битрикса; прошедший час не может уменьшиться (иначе ничего не
     * пишем); замена, курсор на начало запуска.
     */
    private async readAndReplace(
        run: DayStoreTopUpRun,
        cursor: Date,
    ): Promise<DayStoreDayResult> {
        const mark = callsTopUpMark(run.domain, cursor, run.today);
        const { bitrix } = await this.pbx.init(run.domain);
        const read = await new DayStoreCallsReader(
            bitrix.api,
            run.domain,
        ).readFromHour(mark.day, mark.hour);
        const shrunk = shrunkHours(
            run.domain,
            await this.calls.hourCallTotals(run.portalId, mark),
            callsByHour(read.rows),
            run.startedAt,
        );
        if (shrunk.length) {
            throw new Error(
                `звонков за прошедший час стало меньше — ничего не записано: ${shrunk.join('; ')}`,
            );
        }
        const days = await this.calls.replaceFromHour(
            run.portalId,
            mark,
            read.rows,
            run.startedAt,
        );
        for (const day of days) {
            await this.syncs.setRowsCount(
                run.portalId,
                day,
                KPI_DAY_SYNC_SOURCE.calls,
                await this.calls.countDayCalls(run.portalId, day),
            );
        }
        const calls = totalCalls(read.rows);
        await this.syncs.upsertDay(
            run.portalId,
            run.today,
            KPI_DAY_SYNC_SOURCE.callsTopup,
            {
                status: KPI_DAY_SYNC_STATUS.ok,
                rowsCount: calls,
                syncedAt: run.startedAt,
                error: null,
            },
        );
        this.logger.log(
            `${DAY_STORE_LOG_TAG} ${run.domain} дочитка звонков: с ${mark.day} ${mark.hour}:00 — ` +
                `звонков ${calls}, строк часов ${read.rows.length}` +
                (read.withoutUser
                    ? `; без сотрудника ${read.withoutUser}`
                    : '') +
                (days.length ? `; дни ${days.join(', ')}` : ''),
        );
        return {
            day: run.today,
            outcome: DAY_STORE_SYNC_OUTCOME.ok,
            rows: calls,
        };
    }
}
