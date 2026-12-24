import type { Logger } from '@nestjs/common';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type { KpiTaskStoreRunPort } from '../../task-store/source';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import type { KpiDigestFiltersDto } from '../dto/digest-request.dto';
import {
    KPI_DIGEST_SECTION_STATUS,
    type KpiDigestSectionStatus,
} from '../constants/digest-progressive.const';
import type { KpiDigestTasksMetaDto } from '../dto/digest-tasks.dto';
import {
    digestPortalUserIds,
    requestedUsers,
} from '../lib/digest-assemble.util';
import type { DigestExclusive } from '../lib/digest-exclusive.util';
import {
    noDigestCheckpoint,
    type DigestCheckpoint,
} from '../lib/digest-superseded.error';
import { emptyDigestTasksStats, stopwatch } from '../lib/digest-timings.util';
import type {
    DigestTasksSettings,
    DigestTasksSettingsPort,
} from '../services/digest-tasks-settings.reader';
import type {
    DigestDayPartition,
    DigestOverdueSnapshot,
    DigestPlannedPartition,
} from '../types/digest-partition.type';
import type { DigestTasksDay } from '../types/digest-tasks.type';
import type {
    DigestTasksSectionTimings,
    DigestTasksStats,
} from '../types/digest-timings.type';
import type { DigestGenerateTiming } from './digest-day-partitions.loader';
import { DigestOverdueTasksLoader } from './digest-overdue-tasks.loader';
import {
    DigestTasksLoader,
    type DigestTasksBitrix,
    type DigestTasksPortal,
} from './digest-tasks.loader';

/** Всё, что секции нужно от дайджеста одного портала. */
export interface DigestTasksSectionContext {
    domain: string;
    bitrix: DigestTasksBitrix;
    portalModel: Pick<
        PortalModel,
        'getTimezone' | 'getConfiguredSalesTaskGroupId'
    >;
    partitions: DigestPartitionCacheService;
    /** Нет порта — задачи дня выключены (тесты, прогрев без настроек). */
    settings?: DigestTasksSettingsPort;
    /** Замок «уже считается» частей дня; нет — сборка без замка. */
    exclusive?: DigestExclusive;
    /** Проверка между этапами (см. DigestDayPartitionsContext.checkpoint). */
    checkpoint?: DigestCheckpoint;
    /**
     * Счёт хранилища задач на эту сборку (режим портала: база, Битрикс или
     * сверка); нет — только Битрикс, как раньше.
     */
    taskStore?: KpiTaskStoreRunPort;
    logger: Logger;
}

/** Момент и режим сборки секции + готовая копия сегодняшних задач дня. */
export interface DigestSectionTiming extends DigestGenerateTiming {
    /** Сегодняшние партиции задач живут до конца местного дня. */
    keepToday?: boolean;
}

export interface DigestTasksSectionResult {
    /** «Просрочено сейчас»; null — не считается (см. DigestOverdueTasksLoader). */
    overdue: DigestOverdueSnapshot | null;
    /** Задачи дня по сотрудникам; null — выключены, нет группы или сбой. */
    tasks: DigestTasksDay | null;
    tasksMeta: KpiDigestTasksMetaDto;
    /** Раздел задач в ответе: ready, failed (сбой) или off (выключены). */
    status: KpiDigestSectionStatus;
    /** Замер: «просрочено» и задачи дня (мс, задач и вызовов истории). */
    timings: DigestTasksSectionTimings;
    /** Сотрудников в задачах и «просрочено» (выборка + ответственные дня). */
    userCount: number;
}

/** Задачи дня секции: данные, метаданные и состояние раздела. */
export type DigestTasksOfDay = Pick<
    DigestTasksSectionResult,
    'tasks' | 'tasksMeta' | 'status'
>;

/**
 * Настройки задач дня: прочитаны (`null` — порта нет или чтение упало,
 * задачи выключены) или ещё нет (`undefined` — секция прочитает сама).
 */
export type DigestTasksSettingsRead = DigestTasksSettings | null | undefined;

/** Метаданные задач дня у отчёта. */
export function digestTasksMeta(
    tasks: DigestTasksDay | null,
    enabled: boolean,
): KpiDigestTasksMetaDto {
    return {
        enabled,
        dayStart: tasks?.dayStart ?? null,
        computedAt: tasks?.computedAt ?? null,
        truncated: tasks?.truncated ?? false,
    };
}

/**
 * Секция задач Битрикса дайджеста (часть B дайджеста по частям): задачи дня
 * (колонки рядом с «План CRM»), затем «просрочено сейчас» — по запрошенным
 * сотрудникам и всем ответственным дня (база сводки). «Просрочено» —
 * последним (поправка 22.12): на экране его нет, от него зависит только
 * состав «Ø все». Вынесена из DigestUseCase, чтобы он не рос. Обе части
 * fail-open: недоступные задачи — предупреждение и null, события дня
 * отдаются. Замер — мс каждой части и счётчики задач (строка «[digest]»).
 * НЕ Injectable: инстанс Битрикса — в контексте.
 */
export class DigestTasksSection {
    constructor(private readonly ctx: DigestTasksSectionContext) {}

    /**
     * Настройки задач дня портала (fail-open: порта нет или чтение упало —
     * null, задачи выключены). Дайджест по частям читает их до части B,
     * чтобы промежуточный ответ знал, включены ли задачи.
     */
    async readSettings(): Promise<DigestTasksSettings | null> {
        return (
            (await this.ctx.settings
                ?.read(this.ctx.domain)
                .catch(() => null)) ?? null
        );
    }

    async load(
        date: IsoDate,
        filters: KpiDigestFiltersDto,
        [day, planned]: [DigestDayPartition, DigestPlannedPartition],
        timing: DigestSectionTiming,
        warnings: string[],
        settings?: DigestTasksSettingsRead,
    ): Promise<DigestTasksSectionResult> {
        const { now, force } = timing;
        const userIds = [
            ...new Set([
                ...requestedUsers(filters.departament).map(user => user.id),
                ...digestPortalUserIds(day, planned).map(Number),
            ]),
        ];
        const tasksMs = stopwatch();
        const stats = emptyDigestTasksStats();
        const tasks = await this.loadTasks(
            date,
            userIds,
            timing,
            warnings,
            stats,
            settings,
        );
        const tasksTiming = { ms: tasksMs(), ...stats };
        // Между этапами — вне fail-open загрузчиков: остановка не глотается.
        await (this.ctx.checkpoint ?? noDigestCheckpoint)();

        const overdueMs = stopwatch();
        const overdueLoader = this.overdueLoader();
        const overdue = await overdueLoader.loadForDay(
            date,
            userIds,
            { now, force },
            warnings,
        );
        return {
            overdue,
            ...tasks,
            timings: {
                overdueMs: overdueMs(),
                ...(overdueLoader.source
                    ? { overdueSource: overdueLoader.source }
                    : {}),
                tasks: tasksTiming,
            },
            userCount: userIds.length,
        };
    }

    /**
     * Задачи дня по сотрудникам (колонки рядом с «План CRM»); сбой — null.
     * `settings` не передан — читает сам.
     */
    async loadTasks(
        date: IsoDate,
        userIds: readonly number[],
        { now, force, keepToday, freshSince }: DigestSectionTiming,
        warnings: string[],
        stats: DigestTasksStats,
        known?: DigestTasksSettingsRead,
    ): Promise<DigestTasksOfDay> {
        const settings =
            known === undefined ? await this.readSettings() : known;
        if (!settings?.enabled) {
            return {
                tasks: null,
                tasksMeta: digestTasksMeta(null, false),
                status: KPI_DIGEST_SECTION_STATUS.off,
            };
        }
        const tasks = await new DigestTasksLoader(
            this.ctx.bitrix,
            () => this.portal(),
            this.ctx.partitions,
            this.ctx.logger,
            this.ctx.exclusive,
            this.ctx.taskStore,
        ).loadForDay(
            date,
            userIds,
            {
                now,
                force,
                dayStartHour: settings.dayStartHour,
                stats,
                keepToday,
                freshSince,
            },
            warnings,
        );
        return {
            tasks,
            tasksMeta: digestTasksMeta(tasks, true),
            status: this.statusOf(tasks),
        };
    }

    /**
     * Включённые задачи дня: посчитаны — ready; null без группы задач
     * обзвона — off (в Битрикс не ходили); иначе — сбой (предупреждение уже
     * в warnings).
     */
    private statusOf(tasks: DigestTasksDay | null): KpiDigestSectionStatus {
        if (tasks) return KPI_DIGEST_SECTION_STATUS.ready;
        return this.portal().taskGroupId === undefined
            ? KPI_DIGEST_SECTION_STATUS.off
            : KPI_DIGEST_SECTION_STATUS.failed;
    }

    /**
     * Фон: снимок «просрочено сейчас» по всему ростеру отделов продаж
     * (выборка человека берёт из него своих сотрудников).
     */
    refreshOverdueRoster(
        roster: readonly number[],
        options: { now: Date; freshSince: number; ttlSeconds: number },
        warnings: string[],
    ): Promise<DigestOverdueSnapshot | null> {
        return this.overdueLoader().refreshRoster(
            this.portal(),
            roster,
            options,
            warnings,
        );
    }

    private overdueLoader(): DigestOverdueTasksLoader {
        return new DigestOverdueTasksLoader(
            this.ctx.bitrix,
            () => this.portal(),
            this.ctx.partitions,
            this.ctx.logger,
            this.ctx.exclusive,
            this.ctx.taskStore,
        );
    }

    /** Портал читается только когда задачи действительно считаются. */
    private portal(): DigestTasksPortal {
        return {
            domain: this.ctx.domain,
            timezone: this.ctx.portalModel.getTimezone(),
            taskGroupId: this.ctx.portalModel.getConfiguredSalesTaskGroupId(),
        };
    }
}
