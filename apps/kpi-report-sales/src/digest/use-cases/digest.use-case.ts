import { Logger } from '@nestjs/common';
import { BitrixBaseApi } from '@lib/bitrix';
import { PBXService } from '@/modules/pbx';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { buildReportUsersKey, ReportResultCacheService } from '../../report';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    KPI_DIGEST_CACHE_APP,
    KPI_DIGEST_OPEN_DAY_TTL_SECONDS,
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
import type { DigestDayStorePort } from '../types/digest-day-store.type';
import { digestCopyInfo } from '../lib/digest-copy.util';
import { earliestBuiltAt } from '../lib/digest-built-at.util';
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

export interface DigestGenerateOptions {
    /** Обойти чтение партиций и конверта (запись — всегда, write-through). */
    forceRefresh?: boolean;
    /** «Сейчас» для TTL закрытого/открытого дня (тесты). */
    now?: Date;
    /** Попытка задачи очереди (строка замера): 1 — первая. */
    attempt?: number;
    /**
     * Проверка между этапами: обычная задача при «Пересчитать» новее
     * останавливается (DigestSupersededError), ничего не записав.
     */
    checkpoint?: DigestCheckpoint;
    /**
     * Готовая копия (решение владельца 22.12.2026): сегодняшние части живут
     * до конца местного дня портала, а не короткий буфер. Включает воркер
     * там, где копию обновляет фон; иначе части свежеют, как раньше.
     */
    keepToday?: boolean;
}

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
 * потоком.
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

    /**
     * `tasksSettings` нет — задачи дня выключены (tasks: null); `dayStore`
     * нет — звонки только из Битрикса; `locks` нет — части дня собираются
     * без замка «уже считается».
     */
    async init(
        domain: string,
        pbx: PBXService,
        partitions: DigestPartitionCacheService,
        results?: ReportResultCacheService,
        tasksSettings?: DigestTasksSettingsPort,
        dayStore?: DigestDayStorePort,
        locks?: DigestBuildLockPort,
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

        // Без живого фона копия сегодняшнего дня, записанная раньше (когда
        // фон работал), не берётся «как есть» старше обычного буфера.
        const freshSince =
            keepToday || isClosedDay(date, now)
                ? undefined
                : now.getTime() - KPI_DIGEST_OPEN_DAY_TTL_SECONDS * 1000;

        const parts = await new DigestDayPartitionsLoader(
            this.dayContext(exclusive, keepToday, checkpoint),
        ).load(date, { now, force, freshSince }, warnings);
        await checkpoint();

        const section = await new DigestTasksSection(
            this.sectionContext(exclusive, checkpoint),
        ).load(
            date,
            filters,
            [parts.day, parts.planned],
            { now, force, keepToday, freshSince },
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
            dataAsOf: earliestBuiltAt([
                parts.day.builtAt,
                parts.planned.builtAt,
                parts.calls?.builtAt,
                parts.presentations?.builtAt,
                section.tasks?.computedAt,
            ]),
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
        return new DigestTodayRefresher(
            this.dayContext(exclusive, true),
            this.sectionContext(exclusive),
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

    /** Контекст секции задач портала. */
    private sectionContext(
        exclusive: DigestExclusive,
        checkpoint?: DigestCheckpoint,
    ): DigestTasksSectionContext {
        return {
            domain: this.domain,
            bitrix: this.bitrix,
            portalModel: this.portalModel,
            partitions: this.partitions,
            settings: this.tasksSettings,
            exclusive,
            checkpoint,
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
