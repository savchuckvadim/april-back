import { Logger } from '@nestjs/common';
import { BitrixBaseApi } from '@lib/bitrix';
import { PBXService } from '@/modules/pbx';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { buildReportUsersKey, ReportResultCacheService } from '../../report';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    KPI_TASK_STORE_REFRESH,
    type KpiTaskStoreRefresh,
    type KpiTaskStoreRunPort,
    type KpiTaskStoreSourcePort,
} from '../../task-store/source';
import {
    KPI_DIGEST_CACHE_APP,
    KPI_DIGEST_RESULT_TTL_SECONDS,
} from '../constants/digest.const';
import type { KpiDigestFiltersDto } from '../dto/digest-request.dto';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import { buildDigestResultKey } from '../cache/digest-cache-key.util';
import { assembleDigest } from '../lib/digest-assemble.util';
import {
    resolveDigestDealFields,
    type DigestDealFields,
} from '../lib/digest-deal-fields.util';
import {
    digestExclusiveOf,
    type DigestExclusive,
} from '../lib/digest-exclusive.util';
import {
    DigestListFields,
    resolveDigestListFields,
} from '../lib/digest-list-fields.util';
import { assertIsoDate, isClosedDay } from '../lib/digest-period.util';
import {
    digestRunOf,
    formatDigestTimings,
    stopwatch,
} from '../lib/digest-timings.util';
import {
    noDigestCheckpoint,
    type DigestCheckpoint,
} from '../lib/digest-superseded.error';
import type { DigestBuildLockPort } from '../services/digest-build-lock.service';
import type { DigestTasksSettingsPort } from '../services/digest-tasks-settings.reader';
import type { DigestGenerateOptions } from '../types/digest-generate-options.type';
import type { DigestDayStorePort } from '../types/digest-day-store.type';
import { digestCopyAsOf, digestCopyInfo } from '../lib/digest-copy.util';
import { digestFreshSince } from '../lib/digest-freshness.util';
import {
    DigestDayPartitionsLoader,
    type DigestDayPartitionsContext,
} from './digest-day-partitions.loader';
import type { DigestTasksBitrix } from './digest-tasks.loader';
import {
    DigestTodayRefresher,
    type DigestTodayRefreshOptions,
    type DigestTodayRefreshResult,
} from './digest-today.refresher';
import {
    DigestTasksSection,
    type DigestTasksSectionContext,
} from './digest-tasks.section';

/**
 * Дневной дайджест ОП: три партиции дня по всему порталу (события списка
 * sales_kpi, «запланировано на начало дня», фактические звонки) →
 * редукция по сотрудникам → ответ по запрошенной выборке + сводка по всем.
 *
 * Партиции не зависят от состава сотрудников: любой фильтр отчёта
 * собирается из тех же трёх записей кэша (`DigestDayPartitionsLoader`).
 * Звонки — из хранилища показателей по дням в режиме портала `on` (то же
 * решение, что у телефонии отчёта), иначе из Битрикса; fail-open (warning,
 * calls: null): недоступная телефония не должна прятать события дня.
 * Задачи Битрикса («просрочено» и задачи дня рядом с «План CRM») —
 * DigestTasksSection, вне партиций событий. Замер этапов — одна строка
 * журнала «[digest] …» на генерацию. Части дня общие для всех выборок —
 * собираются под замком «уже считается» (`locks`): одновременная генерация
 * того же дня ждёт соседа и берёт часть из кэша, а не читает Битрикс вторым
 * потоком. «Просрочено сейчас» и задачи дня — из хранилища задач по
 * режиму портала (`taskStore`, решение о базе — одно на сборку), иначе из
 * Битрикса.
 *
 * НЕ Injectable: `new DigestUseCase()` + init(domain, pbx, …) per-domain
 * (правило CLAUDE.md про race condition инстансов битрикса).
 */
export class DigestUseCase {
    private readonly logger = new Logger(DigestUseCase.name);
    private domain: string;
    private api: BitrixBaseApi;
    private bitrix: DigestTasksBitrix;
    private portalModel: PortalModel;
    private fields: DigestListFields;
    private dealFields: DigestDealFields;
    private partitions: DigestPartitionCacheService;
    private results?: ReportResultCacheService;
    private tasksSettings?: DigestTasksSettingsPort;
    private dayStore?: DigestDayStorePort;
    private locks?: DigestBuildLockPort;
    private taskStore?: KpiTaskStoreSourcePort;

    /**
     * `tasksSettings` нет — задачи дня выключены (tasks: null); `dayStore`
     * нет — звонки только из Битрикса; `locks` нет — части дня собираются
     * без замка «уже считается»; `taskStore` нет — задачи только из
     * Битрикса.
     */
    async init(
        domain: string,
        pbx: PBXService,
        partitions: DigestPartitionCacheService,
        results?: ReportResultCacheService,
        tasksSettings?: DigestTasksSettingsPort,
        dayStore?: DigestDayStorePort,
        locks?: DigestBuildLockPort,
        taskStore?: KpiTaskStoreSourcePort,
    ): Promise<void> {
        const { portal, PortalModel, bitrix } = await pbx.init(domain);
        if (!portal) throw new Error('Portal not found');
        this.domain = domain;
        this.api = bitrix.api;
        this.bitrix = bitrix;
        this.portalModel = PortalModel;
        this.partitions = partitions;
        this.results = results;
        this.tasksSettings = tasksSettings;
        this.dayStore = dayStore;
        this.locks = locks;
        this.taskStore = taskStore;
        this.fields = resolveDigestListFields(PortalModel);
        this.dealFields = resolveDigestDealFields(PortalModel);
    }

    async generate(
        filters: KpiDigestFiltersDto,
        options: DigestGenerateOptions = {},
    ): Promise<KpiDigestReportDto> {
        const totalMs = stopwatch();
        const date = assertIsoDate(filters.date);
        const now = options.now ?? new Date();
        const force = options.forceRefresh === true;
        const warnings: string[] = [];
        const exclusive = digestExclusiveOf(
            this.locks,
            this.domain,
            this.logger,
        );
        const checkpoint = options.checkpoint ?? noDigestCheckpoint;
        const keepToday = options.keepToday === true;

        // Открытый день: копия старше порога пересобирается. С живым фоном
        // порог — предельный возраст копии; без него — обычные буферы (части
        // дня и задачи раздельно), долгие копии прежнего включения не берутся.
        const closedDay = isClosedDay(date, now);
        const freshSince = digestFreshSince({
            closedDay,
            nowMs: now.getTime(),
            keepToday,
            copyMaxAgeMs: options.copyMaxAgeMs,
        });

        const parts = await new DigestDayPartitionsLoader(
            this.dayContext(exclusive, keepToday, checkpoint),
        ).load(date, { now, force, freshSince: freshSince.parts }, warnings);
        await checkpoint();

        // «Пересчитать» — короткая дочитка задач перед счётом.
        const taskStore = this.taskStoreRun(
            force ? KPI_TASK_STORE_REFRESH.force : KPI_TASK_STORE_REFRESH.auto,
            now,
        );
        const section = await new DigestTasksSection(
            this.sectionContext(exclusive, checkpoint, taskStore),
        ).load(
            date,
            filters,
            [parts.day, parts.planned],
            { now, force, keepToday, freshSince: freshSince.tasks },
            warnings,
        );
        await checkpoint();

        const report = assembleDigest({
            date,
            departament: filters.departament,
            day: parts.day,
            planned: parts.planned,
            calls: parts.calls,
            presentations: parts.presentations,
            overdue: section.overdue,
            tasks: section.tasks,
            tasksMeta: section.tasksMeta,
            catalog: this.fields.catalog,
            listId: this.fields.listId,
            warnings,
            generatedAt: new Date().toISOString(),
            // Подпись только про сегодня, только при готовой копии (живой
            // фон) и только по частям из кэша.
            dataAsOf:
                closedDay || !keepToday
                    ? null
                    : digestCopyAsOf({
                          parts,
                          tasks: section.tasks,
                          startedAt: now.getTime(),
                      }),
        });
        await this.writeResult(date, filters, report);
        this.logger.log(
            formatDigestTimings(
                this.domain,
                date,
                {
                    ...parts.timings,
                    ...section.timings,
                    totalMs: totalMs(),
                    copy: digestCopyInfo({
                        parts,
                        tasks: section.tasks,
                        startedAt: now.getTime(),
                        nowMs: Date.now(),
                    }),
                },
                {
                    ...digestRunOf(filters.departament, force, options.attempt),
                    tasksUsers: section.userCount,
                },
            ),
        );
        return report;
    }

    /**
     * Фоновое обновление готовой копии сегодняшнего дня (решение владельца
     * 22.12.2026; зовёт DigestRefreshService в фоновом контексте вызова).
     * Конверты результатов не трогает — только части дня, задачи и снимок
     * «просрочено» по ростеру.
     */
    refreshToday(
        options: DigestTodayRefreshOptions,
    ): Promise<DigestTodayRefreshResult> {
        const exclusive = digestExclusiveOf(
            this.locks,
            this.domain,
            this.logger,
        );
        // Фон: без дочитки на входе — база берётся, если не старше предела.
        const taskStore = this.taskStoreRun(
            KPI_TASK_STORE_REFRESH.none,
            options.now,
        );
        return new DigestTodayRefresher(
            this.dayContext(exclusive, true),
            this.sectionContext(exclusive, undefined, taskStore),
            this.logger,
        ).run(options);
    }

    /** Контекст частей дня портала (общий у открытия и фонового обновления). */
    private dayContext(
        exclusive: DigestExclusive,
        keepToday: boolean,
        checkpoint?: DigestCheckpoint,
    ): DigestDayPartitionsContext {
        return {
            domain: this.domain,
            api: this.api,
            fields: this.fields,
            dealFields: this.dealFields,
            cache: this.partitions,
            store: this.dayStore,
            exclusive,
            checkpoint,
            keepTodayTz: keepToday ? this.portalModel.getTimezone() : undefined,
            logger: this.logger,
        };
    }

    /** Счёт хранилища задач сборки; нет порта или группы обзвона — без него. */
    private taskStoreRun(
        refresh: KpiTaskStoreRefresh,
        now: Date,
    ): KpiTaskStoreRunPort | undefined {
        if (!this.taskStore) return undefined;
        const groupId = this.portalModel.getConfiguredSalesTaskGroupId();
        if (groupId === undefined) return undefined;
        return this.taskStore.begin({
            domain: this.domain,
            groupId,
            refresh,
            now,
        });
    }

    /** Контекст секции задач портала. */
    private sectionContext(
        exclusive: DigestExclusive,
        checkpoint?: DigestCheckpoint,
        taskStore?: KpiTaskStoreRunPort,
    ): DigestTasksSectionContext {
        return {
            domain: this.domain,
            bitrix: this.bitrix,
            portalModel: this.portalModel,
            partitions: this.partitions,
            settings: this.tasksSettings,
            exclusive,
            checkpoint,
            taskStore,
            logger: this.logger,
        };
    }

    /** Write-through конверта результата по выборке (воркер, снапшот). */
    private async writeResult(
        date: IsoDate,
        filters: KpiDigestFiltersDto,
        report: KpiDigestReportDto,
    ): Promise<void> {
        if (!this.results) return;
        const usersKey = buildReportUsersKey(
            filters.departament.map(user => user.ID),
        );
        await this.results.setReady(
            KPI_DIGEST_CACHE_APP,
            this.domain,
            buildDigestResultKey(date, usersKey),
            report,
            KPI_DIGEST_RESULT_TTL_SECONDS,
        );
    }
}
