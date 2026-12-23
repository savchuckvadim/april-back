import { Logger } from '@nestjs/common';
import { BitrixBaseApi } from '@lib/bitrix';
import { PBXService } from '@/modules/pbx';
import { ReportResultCacheService } from '../../report';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    KPI_TASK_STORE_REFRESH,
    type KpiTaskStoreRefresh,
    type KpiTaskStoreRunPort,
    type KpiTaskStoreSourcePort,
} from '../../task-store/source';
import type { KpiDigestFiltersDto } from '../dto/digest-request.dto';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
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
import {
    noDigestCheckpoint,
    type DigestCheckpoint,
} from '../lib/digest-superseded.error';
import type { DigestBuildLockPort } from '../services/digest-build-lock.service';
import type { DigestTasksSettingsPort } from '../services/digest-tasks-settings.reader';
import type { DigestGenerateOptions } from '../types/digest-generate-options.type';
import type { DigestDayStorePort } from '../types/digest-day-store.type';
import {
    DigestDayPartitionsLoader,
    type DigestDayPartitionsContext,
} from './digest-day-partitions.loader';
import { DigestGeneration } from './digest-generation';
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

    /**
     * Генерация по выборке: части A → B → C подряд, промежуточные ответы
     * при `progressive` (`DigestGeneration`). Замки и проверка «Пересчитать»
     * новее — общие у всех частей этой генерации.
     */
    generate(
        filters: KpiDigestFiltersDto,
        options: DigestGenerateOptions = {},
    ): Promise<KpiDigestReportDto> {
        const exclusive = digestExclusiveOf(
            this.locks,
            this.domain,
            this.logger,
        );
        const checkpoint = options.checkpoint ?? noDigestCheckpoint;
        const now = options.now ?? new Date();
        // «Пересчитать» — короткая дочитка задач перед счётом; решение о базе
        // одно на сборку (то же «сейчас», что у генерации).
        const taskStore = this.taskStoreRun(
            options.forceRefresh === true
                ? KPI_TASK_STORE_REFRESH.force
                : KPI_TASK_STORE_REFRESH.auto,
            now,
        );
        return new DigestGeneration({
            domain: this.domain,
            fields: this.fields,
            results: this.results,
            loader: new DigestDayPartitionsLoader(
                this.dayContext(
                    exclusive,
                    options.keepToday === true,
                    checkpoint,
                ),
            ),
            section: new DigestTasksSection(
                this.sectionContext(exclusive, checkpoint, taskStore),
            ),
            logger: this.logger,
        }).run(filters, { ...options, now });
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
}
