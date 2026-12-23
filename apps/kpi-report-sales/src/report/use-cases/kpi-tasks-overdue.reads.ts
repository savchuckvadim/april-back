import type { Logger } from '@nestjs/common';
import { REPORT_TASK_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import {
    compareTaskStoreCounts,
    KPI_TASK_STORE_CONSUMER,
    KPI_TASK_STORE_REFRESH,
    KPI_TASK_STORE_VALUE_SOURCE,
    type KpiTaskStoreRunPort,
    type KpiTaskStoreSourcePort,
    type KpiTaskStoreValueSource,
} from '../../task-store/source';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import {
    KpiTasksOverdueCache,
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
}

/**
 * «Просрочено (задачи)» одного расчёта: из хранилища задач (режим портала
 * `on`, база готова и свежая) — строки базы тем же правилом
 * `isReportTaskOverdue`, без предохранителя и без кэша закрытых месяцев
 * (там число из Битрикса); `shadow` — оба, отдаём Битрикс, расхождения в
 * журнал; иначе — как раньше (Битрикс, кэш закрытых месяцев). Решение о
 * базе — одно на расчёт (путь хранилища и путь Битрикса делят его).
 * Строка журнала `[report] <домен> просрочки задач N мс (база|Битрикс)`.
 * НЕ Injectable: создаётся расчётом отчёта.
 */
export class KpiTasksOverdueReads {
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
        if (this.enabled) this.logLine(Date.now() - startedAt, source);
        return value;
    }

    private async compute(
        run: KpiTaskStoreRunPort,
        bitrixOf: () => Promise<KpiReportExtrasBitrix>,
    ): Promise<{
        value: KpiTasksOverdueCounts;
        source: KpiTaskStoreValueSource;
    }> {
        const { period, departament, now } = this.input;
        const userIds = departament.map(user => String(user.ID));
        let truncatedUserIds: string[] = [];
        return run.compute(KPI_TASK_STORE_CONSUMER.reportOverdue, {
            period: `${period.fromIso}…${period.toIsoInclusive}`,
            bitrix: async mode => {
                const read = async () => {
                    const result = await this.fromBitrix(bitrixOf);
                    truncatedUserIds = result.truncatedUserIds;
                    return result;
                };
                // В режиме `on` кэш закрытых месяцев не читаем и не пишем:
                // там число из Битрикса, а считаем мы из базы.
                return mode === REPORT_TASK_STORE_MODE.on
                    ? (await read()).counts
                    : this.cached.through(read);
            },
            store: async reads =>
                countReportTasksOverdue(
                    userIds,
                    await reads.rows(reportResponsibleIds(userIds), [
                        reportOverdueStoreRange(
                            period,
                            this.input.portal.timezone(),
                        ),
                    ]),
                    now.valueOf(),
                ),
            check: (bitrix, store) =>
                compareTaskStoreCounts(bitrix, store, {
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

    private logLine(ms: number, source: KpiTaskStoreValueSource): void {
        this.input.logger.log(
            `${KPI_REPORT_LOG_TAG} ${this.input.portal.domain} просрочки задач ${ms} мс (${source})`,
        );
    }
}
