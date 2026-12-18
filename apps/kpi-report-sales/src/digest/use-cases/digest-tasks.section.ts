import type { Logger } from '@nestjs/common';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import type { KpiDigestFiltersDto } from '../dto/digest-request.dto';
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
import type { DigestTasksSettingsPort } from '../services/digest-tasks-settings.reader';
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
import {
    DigestOverdueTasksLoader,
    type DigestOverduePortal,
} from './digest-overdue-tasks.loader';
import {
    DigestTasksLoader,
    type DigestTasksBitrix,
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
    logger: Logger;
}

export interface DigestTasksSectionResult {
    /** «Просрочено сейчас»; null — не считается (см. DigestOverdueTasksLoader). */
    overdue: DigestOverdueSnapshot | null;
    /** Задачи дня по сотрудникам; null — выключены, нет группы или сбой. */
    tasks: DigestTasksDay | null;
    tasksMeta: KpiDigestTasksMetaDto;
    /** Замер: «просрочено» и задачи дня (мс, задач и вызовов истории). */
    timings: DigestTasksSectionTimings;
    /** Сотрудников в задачах и «просрочено» (выборка + ответственные дня). */
    userCount: number;
}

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
 * Секция задач Битрикса дайджеста: «просрочено сейчас» и задачи дня (колонки
 * рядом с «План CRM») — по запрошенным сотрудникам и всем ответственным дня
 * (база сводки). Вынесена из DigestUseCase, чтобы он не рос. Обе части
 * fail-open: недоступные задачи — предупреждение и null, события дня
 * отдаются. Замер — мс каждой части и счётчики задач (строка «[digest]»).
 * НЕ Injectable: инстанс Битрикса — в контексте.
 */
export class DigestTasksSection {
    constructor(private readonly ctx: DigestTasksSectionContext) {}

    async load(
        date: IsoDate,
        filters: KpiDigestFiltersDto,
        [day, planned]: [DigestDayPartition, DigestPlannedPartition],
        { now, force }: { now: Date; force: boolean },
        warnings: string[],
    ): Promise<DigestTasksSectionResult> {
        const userIds = [
            ...new Set([
                ...requestedUsers(filters.departament).map(user => user.id),
                ...digestPortalUserIds(day, planned).map(Number),
            ]),
        ];
        const overdueMs = stopwatch();
        const overdue = await new DigestOverdueTasksLoader(
            this.ctx.bitrix,
            () => this.portal(),
            this.ctx.partitions,
            this.ctx.logger,
            this.ctx.exclusive,
        ).loadForDay(date, userIds, { now, force }, warnings);
        const overdueTiming = overdueMs();
        // Между этапами — вне fail-open загрузчиков: остановка не глотается.
        await (this.ctx.checkpoint ?? noDigestCheckpoint)();

        const tasksMs = stopwatch();
        const stats = emptyDigestTasksStats();
        const tasks = await this.loadTasks(
            date,
            userIds,
            { now, force },
            warnings,
            stats,
        );
        return {
            overdue,
            ...tasks,
            timings: {
                overdueMs: overdueTiming,
                tasks: { ms: tasksMs(), ...stats },
            },
            userCount: userIds.length,
        };
    }

    private async loadTasks(
        date: IsoDate,
        userIds: readonly number[],
        { now, force }: { now: Date; force: boolean },
        warnings: string[],
        stats: DigestTasksStats,
    ): Promise<Pick<DigestTasksSectionResult, 'tasks' | 'tasksMeta'>> {
        const settings = await this.ctx.settings
            ?.read(this.ctx.domain)
            .catch(() => null);
        if (!settings?.enabled) {
            return { tasks: null, tasksMeta: digestTasksMeta(null, false) };
        }
        const tasks = await new DigestTasksLoader(
            this.ctx.bitrix,
            () => this.portal(),
            this.ctx.partitions,
            this.ctx.logger,
            this.ctx.exclusive,
        ).loadForDay(
            date,
            userIds,
            { now, force, dayStartHour: settings.dayStartHour, stats },
            warnings,
        );
        return { tasks, tasksMeta: digestTasksMeta(tasks, true) };
    }

    /** Портал читается только когда задачи действительно считаются. */
    private portal(): DigestOverduePortal {
        return {
            domain: this.ctx.domain,
            timezone: this.ctx.portalModel.getTimezone(),
            taskGroupId: this.ctx.portalModel.getConfiguredSalesTaskGroupId(),
        };
    }
}
