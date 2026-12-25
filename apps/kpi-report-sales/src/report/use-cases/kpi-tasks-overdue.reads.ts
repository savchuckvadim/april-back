import type { Logger } from '@nestjs/common';
import {
    compareTaskStoreCounts,
    KPI_TASK_STORE_CONSUMER,
    KPI_TASK_STORE_REFRESH,
    KPI_TASK_STORE_VALUE_SOURCE,
    type KpiTaskStoreReads,
    type KpiTaskStoreRunPort,
    type KpiTaskStoreSourcePort,
    type KpiTaskStoreValueSource,
} from '../../task-store/source';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import {
    KpiTasksOverdueCache,
    type KpiTasksOverdueLookup,
    type KpiTasksOverdueReadResult,
} from '../cache/kpi-tasks-overdue.cache';
import type { ReportResultCacheService } from '../cache/report-result-cache.service';
import { KPI_REPORT_LOG_TAG } from '../constants/report-queue.const';
import { REPORT_TASKS_OVERDUE_COLUMN } from '../lib/report-extra-columns.util';
import type { ReportRowColumn } from '../lib/report-row.util';
import {
    countReportTasksOverdue,
    reportOverdueStoreRange,
    reportResponsibleIds,
} from '../lib/report-tasks-overdue-store.util';
import {
    reportCellKey,
    type ReportTruncatedCells,
} from '../lib/report-truncation.util';
import {
    hasTasksOverdueColumn,
    type KpiReportExtrasBitrix,
    type KpiReportExtrasLoader,
    type KpiReportExtrasPortal,
    type KpiTasksOverdueCounts,
} from './kpi-report-extras.loader';
import { KpiTasksOverdueFlight } from './kpi-tasks-overdue.flight';

/** Почему число из кэша закрытых месяцев не сверяем с базой на сейчас. */
const cachedOverdueNoCheck = (generatedAt: string): string =>
    `число Битрикса из кэша закрытых месяцев (записано ${generatedAt || 'когда — неизвестно'}) — «Пересчитать» сверит заново`;

/** Число базы задач до дочитки на входе: на какой момент оно верно. */
export interface KpiTasksOverdueBeforeRefresh {
    counts: KpiTasksOverdueCounts;
    asOf: Date;
}

/** База задач для первых цифр отчёта (`KpiReportStorePartials`). */
export interface KpiTasksOverdueStorePort {
    /** Колонка придёт из базы задач, без Битрикса. */
    fromStore(): Promise<boolean>;
    /** Число базы сразу, до дочитки на входе; нечего показать — null. */
    beforeRefresh(): Promise<KpiTasksOverdueBeforeRefresh | null>;
}

/** Всё, что нужно «Просрочено (задачи)» одного расчёта отчёта. */
export interface KpiTasksOverdueReadsInput {
    departament: readonly BXUserDto[];
    period: NormalizedReportPeriod;
    columns: readonly ReportRowColumn[];
    now: Date;
    /** «Пересчитать»: кэш не читать, перед базой — короткая дочитка. */
    force: boolean;
    portal: KpiReportExtrasPortal;
    cache?: Pick<ReportResultCacheService, 'getEnvelope' | 'setReady'>;
    /** Хранилище задач; нет — только Битрикс, как раньше. */
    taskStore?: KpiTaskStoreSourcePort;
    /** Свой экземпляр (параллельно с воротами) и основной (после батча). */
    bitrix: {
        own: () => Promise<KpiReportExtrasBitrix>;
        main: KpiReportExtrasBitrix;
    };
    loaderOf: (bitrix: KpiReportExtrasBitrix) => KpiReportExtrasLoader;
    /** Ячейки расчёта, посчитанные по неполной выборке (сюда добавляются). */
    truncated: ReportTruncatedCells;
    logger: Pick<Logger, 'log'>;
    /** Колонка прочитана: откуда и за сколько мс (метрики). */
    onRead?: (source: KpiTaskStoreValueSource, ms: number) => void;
}

/**
 * «Просрочено (задачи)» одного расчёта: из хранилища задач (режим портала
 * `on`, база готова и свежая) — строки базы тем же правилом
 * `isReportTaskOverdue`, без предохранителя и без кэша закрытых месяцев
 * (там число из Битрикса); `shadow` — оба, отдаём Битрикс, расхождения в
 * журнал (число Битрикса из кэша закрытых месяцев с базой на сейчас не
 * сравниваем — «сверки нет»); иначе, в том числе когда база не готова в
 * `on`, — как раньше (Битрикс, кэш закрытых месяцев). Решение о
 * базе — одно на расчёт (путь хранилища и путь Битрикса делят его).
 * Строка журнала `[report] <домен> просрочки задач N мс (база|Битрикс)`.
 * НЕ Injectable: создаётся расчётом отчёта.
 */
export class KpiTasksOverdueReads implements KpiTasksOverdueStorePort {
    private readonly enabled: boolean;
    private readonly cached: KpiTasksOverdueCache;
    private run: KpiTaskStoreRunPort | null | undefined;

    constructor(private readonly input: KpiTasksOverdueReadsInput) {
        this.enabled = hasTasksOverdueColumn(input.columns);
        this.cached = new KpiTasksOverdueCache(input.cache, {
            domain: input.portal.domain,
            period: input.period,
            departament: input.departament,
            now: input.now,
            force: input.force,
            enabled: this.enabled,
            groupId: () => input.portal.taskGroupId(),
        });
    }

    flight(): KpiTasksOverdueFlight {
        return new KpiTasksOverdueFlight({
            parallel: () =>
                this.enabled
                    ? this.read(this.input.bitrix.own)
                    : Promise.resolve(new Map()),
            inline: () =>
                this.read(() => Promise.resolve(this.input.bitrix.main)),
        });
    }

    /**
     * Колонка возьмётся из базы задач, без Битрикса, — решение счёта
     * хранилища задач (`KpiTaskStoreRun`: режим `on`, база готова), то же,
     * что у самого чтения. Нет колонки или хранилища задач — false.
     */
    async fromStore(): Promise<boolean> {
        const run = this.storeRun();
        return run !== null && (await run.servesFromStore());
    }

    /**
     * Число базы как есть, не дожидаясь дочитки на входе (до 15 с после
     * простоя), — только для первых цифр; итог — `flight()`.
     */
    async beforeRefresh(): Promise<KpiTasksOverdueBeforeRefresh | null> {
        const stored = await this.storeRun()?.beforeRefresh(reads =>
            this.countStored(reads),
        );
        return stored ? { counts: stored.value, asOf: stored.asOf } : null;
    }

    /** Счёт по строкам базы — тем же правилом, что у строк Битрикса. */
    private async countStored(
        reads: KpiTaskStoreReads,
    ): Promise<KpiTasksOverdueCounts> {
        const { period, departament, now, portal } = this.input;
        const userIds = departament.map(user => String(user.ID));
        const rows = await reads.rows(reportResponsibleIds(userIds), [
            reportOverdueStoreRange(period, portal.timezone()),
        ]);
        return countReportTasksOverdue(userIds, rows, now.valueOf());
    }

    private async read(
        bitrixOf: () => Promise<KpiReportExtrasBitrix>,
    ): Promise<KpiTasksOverdueCounts> {
        const startedAt = Date.now();
        const run = this.storeRun();
        const { value, source } = run
            ? await this.compute(run, bitrixOf)
            : {
                  value: await this.cached.through(() =>
                      this.fromBitrix(bitrixOf),
                  ),
                  source: KPI_TASK_STORE_VALUE_SOURCE.bitrix,
              };
        if (this.enabled) this.report(Date.now() - startedAt, source);
        return value;
    }

    private async compute(
        run: KpiTaskStoreRunPort,
        bitrixOf: () => Promise<KpiReportExtrasBitrix>,
    ): Promise<{
        value: KpiTasksOverdueCounts;
        source: KpiTaskStoreValueSource;
    }> {
        const { period, departament } = this.input;
        const userIds = departament.map(user => String(user.ID));
        let truncatedUserIds: string[] = [];
        let cached: KpiTasksOverdueLookup['cached'] = null;
        return run.compute(KPI_TASK_STORE_CONSUMER.reportOverdue, {
            period: `${period.fromIso}…${period.toIsoInclusive}`,
            // Прежний путь целиком, с кэшем закрытых месяцев: зовётся только
            // при off, неготовой базе и числом людям в shadow — путь из базы
            // (store) кэш не читает и не пишет.
            bitrix: async () => {
                const lookup = await this.cached.lookup(async () => {
                    const result = await this.fromBitrix(bitrixOf);
                    truncatedUserIds = result.truncatedUserIds;
                    return result;
                });
                cached = lookup.cached;
                return lookup.counts;
            },
            store: reads => this.countStored(reads),
            check: (bitrix, store) =>
                cached
                    ? { unchecked: cachedOverdueNoCheck(cached.generatedAt) }
                    : compareTaskStoreCounts(bitrix, store, {
                          userIds,
                          skipUserIds: truncatedUserIds,
                      }),
        });
    }

    /** Чтение из Битрикса, как раньше; обрезанные ячейки — в расчёт. */
    private async fromBitrix(
        bitrixOf: () => Promise<KpiReportExtrasBitrix>,
    ): Promise<KpiTasksOverdueReadResult & { truncatedUserIds: string[] }> {
        const { departament, period, columns, now } = this.input;
        const cells: ReportTruncatedCells = new Set<string>();
        const counts = await this.input
            .loaderOf(await bitrixOf())
            .tasksOverdue(departament, period, columns, now, cells);
        cells.forEach(cell => this.input.truncated.add(cell));
        const truncatedUserIds = departament
            .map(user => String(user.ID))
            .filter(userId =>
                cells.has(
                    reportCellKey(
                        userId,
                        REPORT_TASKS_OVERDUE_COLUMN.innerCode,
                    ),
                ),
            );
        return { counts, truncated: cells.size > 0, truncatedUserIds };
    }

    /**
     * Счёт хранилища задач — только при колонке и заданной группе обзвона
     * (иначе прежний путь сам скажет «группа не задана» и отдаст нули).
     */
    private storeRun(): KpiTaskStoreRunPort | null {
        if (this.run !== undefined) return this.run;
        const groupId =
            this.enabled && this.input.taskStore
                ? this.input.portal.taskGroupId()
                : undefined;
        this.run =
            groupId === undefined || !this.input.taskStore
                ? null
                : this.input.taskStore.begin({
                      domain: this.input.portal.domain,
                      groupId,
                      refresh: this.input.force
                          ? KPI_TASK_STORE_REFRESH.force
                          : KPI_TASK_STORE_REFRESH.auto,
                      now: this.input.now,
                  });
        return this.run;
    }

    private report(ms: number, source: KpiTaskStoreValueSource): void {
        this.input.onRead?.(source, ms);
        this.input.logger.log(
            `${KPI_REPORT_LOG_TAG} ${this.input.portal.domain} просрочки задач ${ms} мс (${source})`,
        );
    }
}
