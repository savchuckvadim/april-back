import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    KPI_DAY_SYNC_SOURCE,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    KpiEventFactRepository,
} from '@lib/kpi-day-store';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    DayStoreDayLoadRunner,
    type DayLoadOutcome,
    type DayLoadStrategy,
    type DayLoadTarget,
} from '../lib/day-store-day-load.runner';
import { resolveDayStoreListFields } from '../lib/day-store-list-fields.util';
import { dayLoadLine } from '../lib/day-store-log.util';
import {
    guardEmptyRead,
    refreshRowsCounts,
    type DayStoreDayResult,
    type DayStoreSyncOptions,
} from '../lib/day-store-sync.types';
import { DayStoreDayReader } from '../use-cases/day-store-day.reader';
import { DayStoreLockService } from './day-store-lock.service';

/**
 * Полная загрузка записей «ОП KPI» по дням: прочитать день из Битрикса →
 * защита от пустой выгрузки (обход — force) → запись по разнице → строка
 * состояния `events`. Общий ход (будущее, закрытые, троттлинг сегодня,
 * замок, строка состояния, лимит Битрикса — «повторить позже», ошибка
 * дня) — `DayStoreDayLoadRunner`, общий с телефонией. Курсор дочитки
 * полные загрузки не двигают. Битрикс — через `PBXService.init(domain)`
 * один раз на вызов, инстанс — в локальной переменной (в this — только
 * PBXService).
 */
@Injectable()
export class DayStoreSyncService {
    private readonly logger = new Logger(DayStoreSyncService.name);
    private readonly runner: DayStoreDayLoadRunner;

    constructor(
        private readonly pbx: PBXService,
        portals: KpiDayStorePortalResolver,
        private readonly facts: KpiEventFactRepository,
        private readonly syncs: KpiDaySyncRepository,
        locks: DayStoreLockService,
    ) {
        this.runner = new DayStoreDayLoadRunner({
            portals,
            syncs,
            locks,
            logger: this.logger,
        });
    }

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
    syncDays(
        domain: string,
        days: readonly string[],
        options: DayStoreSyncOptions = {},
    ): Promise<DayStoreDayResult[]> {
        const strategy: DayLoadStrategy<DayStoreDayReader> = {
            source: KPI_DAY_SYNC_SOURCE.events,
            title: '',
            openContext: async () => {
                const { PortalModel, bitrix } = await this.pbx.init(domain);
                return new DayStoreDayReader(
                    bitrix.api,
                    resolveDayStoreListFields(PortalModel),
                    options.waitForLimit === true,
                );
            },
            load: (reader, target, written) =>
                this.loadDay(reader, target, written),
        };
        return this.runner.run(domain, days, options, strategy);
    }

    /** Чтение → защита → запись по разнице; дни, откуда уехали строки, — после. */
    private async loadDay(
        reader: DayStoreDayReader,
        target: DayLoadTarget,
        written: (recount: () => Promise<void>) => void,
    ): Promise<DayLoadOutcome> {
        const { portalId, domain, day } = target;
        const read = await reader.read(day as IsoDate);
        const stored = await this.facts.countDay(portalId, day);
        const accepted = guardEmptyRead(target, stored, read.facts.length);
        const result = await this.facts.replaceDay(
            portalId,
            day,
            read.facts,
            target.startedAt,
        );
        const repos = { facts: this.facts, syncs: this.syncs };
        // День уже записан: при сбое дальше — число строк его и дней,
        // откуда уехали строки.
        written(() =>
            refreshRowsCounts(repos, portalId, [
                ...new Set([day, ...result.changedDays]),
            ]),
        );
        return {
            rows: result.inserted + result.updated + result.unchanged,
            line: dayLoadLine(domain, day, read, result, accepted),
            after: () =>
                refreshRowsCounts(repos, portalId, result.changedDays, day),
        };
    }
}
