import type { Logger } from '@nestjs/common';
import type { ETimeZone } from '@lib/shared/lib/date';
import type { KpiTasksBitrix } from '../../report';
import type { KpiTaskStoreRunPort } from '../../task-store/source';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { buildDigestTasksKey } from '../cache/digest-cache-key.util';
import type { DigestCacheEntry } from '../cache/digest-partition-cache.service';
import { KPI_DIGEST_CACHE_GROUPS } from '../constants/digest.const';
import { KPI_DIGEST_TASKS_WARNINGS } from '../constants/digest-tasks.const';
import {
    runDigestDirectly,
    type DigestExclusive,
} from '../lib/digest-exclusive.util';
import { isBuiltBefore } from '../lib/digest-built-at.util';
import { needsDigestTaskHistory } from '../lib/digest-task-classify.util';
import {
    digestTasksBounds,
    ttlForDigestTasks,
} from '../lib/digest-tasks-bounds.util';
import { addDigestTasksSource } from '../lib/digest-timings.util';
import { buildDigestTasksPartition } from '../lib/digest-tasks-partition.util';
import type {
    DigestTasksBounds,
    DigestTasksDay,
    DigestTasksUserPartition,
} from '../types/digest-tasks.type';
import type { DigestTasksStats } from '../types/digest-timings.type';
import {
    DigestTaskHistoryReader,
    type DigestTaskHistoryBitrix,
    type DigestTaskHistoryCache,
} from './digest-task-history.reader';
import { DigestTaskCandidatesReader } from './digest-task-candidates.reader';

// Выборки дня — у читателя кандидатов (общие у Битрикса и базы задач).
export { digestTaskRanges } from './digest-task-candidates.reader';

/** Инстанс Битрикса задач дня: список задач и их история — один инстанс. */
export type DigestTasksBitrix = KpiTasksBitrix & DigestTaskHistoryBitrix;

/** Портал подсчёта: домен, часовой пояс, группа задач обзвона (не задана — undefined). */
export interface DigestTasksPortal {
    domain: string;
    timezone: ETimeZone;
    taskGroupId: number | undefined;
}

export interface DigestTasksLoadOptions {
    now: Date;
    /** Перечитать партиции (кэш истории задач при этом не сбрасывается). */
    force: boolean;
    /** Час начала рабочего дня по графику портала (8.5 = 8:30). */
    dayStartHour: number;
    /** Счётчики замера дайджеста: сюда добавляются задачи и вызовы истории. */
    stats?: DigestTasksStats;
    /** Готовая копия: сегодняшние партиции живут до конца местного дня. */
    keepToday?: boolean;
    /**
     * Фоновое обновление: партиции, собранные раньше этого момента (мс),
     * считаются устаревшими и пересобираются (см. DigestGenerateTiming).
     */
    freshSince?: number;
}

/** Кэш дайджеста: партиции и история — пакетно (DigestPartitionCacheService). */
export type DigestTasksCache = DigestTaskHistoryCache;

/**
 * Задачи Битрикса дня по сотрудникам (колонки дайджеста рядом с «План
 * CRM»): кандидаты (`DigestTaskCandidatesReader`: база задач по режиму
 * портала или Битрикс) → история тех, кому она нужна
 * (`DigestTaskHistoryReader`, с кэшем) → классификация → партиция на
 * сотрудника. Партиция кэшируется на сотрудника и день: закрытый день —
 * долго, сегодня и обрезанная — 5 минут. Сборка недостающих — под замками
 * «уже считается» по ключу партиции (день + сотрудник, `exclusive`):
 * одновременный расчёт того же дня ждёт соседа только по совпавшим
 * сотрудникам и берёт их партиции из кэша, остальных собирает сам;
 * «Пересчитать» не ждёт. По образцу DigestOverdueTasksLoader. НЕ
 * Injectable: инстанс Битрикса — параметр.
 */
export class DigestTasksLoader {
    constructor(
        private readonly bitrix: DigestTasksBitrix,
        /** Портал читается только когда задачи действительно считаются. */
        private readonly portalOf: () => DigestTasksPortal,
        private readonly cache: DigestTasksCache,
        private readonly logger: Logger,
        private readonly exclusive: DigestExclusive = runDigestDirectly,
        /** Счёт хранилища задач (режим портала); нет — только Битрикс. */
        private readonly taskStore?: KpiTaskStoreRunPort,
    ) {}

    /**
     * Для дайджеста. Группа обзвона у портала не задана — в Битрикс не
     * ходим: warn в лог и null. Сбой — предупреждение и null (fail-open,
     * как «просрочено»): задачи не должны прятать события дня.
     */
    async loadForDay(
        date: IsoDate,
        userIds: readonly number[],
        options: DigestTasksLoadOptions,
        warnings: string[],
    ): Promise<DigestTasksDay | null> {
        let domain = '';
        try {
            const portal = this.portalOf();
            domain = portal.domain;
            if (portal.taskGroupId === undefined) {
                this.logger.warn(
                    `[${domain}] задачи дня: группа задач обзвона у портала не задана — не считаются`,
                );
                return null;
            }
            const day = await this.load(
                { ...portal, taskGroupId: portal.taskGroupId },
                date,
                userIds,
                options,
            );
            warnings.push(...digestTasksWarnings(day));
            return day;
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(`[${domain}] задачи дня: ${message}`);
            warnings.push(KPI_DIGEST_TASKS_WARNINGS.UNAVAILABLE(message));
            return null;
        }
    }

    /** Партиции сотрудников: кэш (кроме force) + сборка недостающих, write-through. */
    async load(
        portal: DigestTasksPortal & { taskGroupId: number },
        date: IsoDate,
        userIds: readonly number[],
        options: DigestTasksLoadOptions,
    ): Promise<DigestTasksDay> {
        const bounds = digestTasksBounds(
            date,
            portal.timezone,
            options.dayStartHour,
            options.now,
        );
        const ids = [...new Set(userIds)];
        const cached = options.force
            ? ids.map(() => null)
            : await this.readPartitions(
                  portal.domain,
                  date,
                  ids,
                  options.freshSince,
              );
        const byUser: Record<string, DigestTasksUserPartition> = {};
        const missing: number[] = [];
        ids.forEach((userId, index) => {
            const hit = cached[index];
            if (hit) byUser[String(userId)] = hit;
            else missing.push(userId);
        });
        if (missing.length) {
            const built = await this.exclusive<
                number,
                DigestTasksUserPartition
            >({
                keys: missing,
                nameOf: userId => buildDigestTasksKey(date, userId),
                force: options.force,
                read: users =>
                    this.readPartitionMap(
                        portal.domain,
                        date,
                        users,
                        options.freshSince,
                    ),
                build: users =>
                    this.buildAndStore(portal, bounds, users, options),
            });
            for (const [userId, partition] of built) {
                byUser[String(userId)] = partition;
            }
        }
        const partitions = Object.values(byUser);
        return {
            byUser,
            dayStart: new Date(bounds.t0).toISOString(),
            computedAt:
                partitions.map(partition => partition.computedAt).sort()[0] ??
                new Date(bounds.now).toISOString(),
            truncated: partitions.some(partition => partition.truncated),
        };
    }

    /** Сборка партиций сотрудников и запись в кэш (write-through). */
    private async buildAndStore(
        portal: DigestTasksPortal & { taskGroupId: number },
        bounds: DigestTasksBounds,
        userIds: readonly number[],
        options: DigestTasksLoadOptions,
    ): Promise<Map<number, DigestTasksUserPartition>> {
        const built = await this.build(portal, bounds, userIds, options.stats);
        await this.cache.setMany(
            portal.domain,
            built.map(partition =>
                partitionEntry(partition, bounds, options.keepToday === true),
            ),
        );
        return new Map(built.map(partition => [partition.userId, partition]));
    }

    /** Готовые партиции сотрудников из кэша (промах — нет в карте). */
    private async readPartitionMap(
        domain: string,
        date: IsoDate,
        userIds: readonly number[],
        freshSince?: number,
    ): Promise<Map<number, DigestTasksUserPartition>> {
        const cached = await this.readPartitions(
            domain,
            date,
            userIds,
            freshSince,
        );
        const ready = new Map<number, DigestTasksUserPartition>();
        userIds.forEach((userId, index) => {
            const partition = cached[index];
            if (partition) ready.set(userId, partition);
        });
        return ready;
    }

    /**
     * Сборка партиций сотрудников без кэша партиций (история — с кэшем);
     * `stats` — счётчики замера: задач прочитано, вызовов истории.
     */
    async build(
        portal: DigestTasksPortal & { taskGroupId: number },
        bounds: DigestTasksBounds,
        userIds: readonly number[],
        stats?: DigestTasksStats,
    ): Promise<DigestTasksUserPartition[]> {
        const found = await new DigestTaskCandidatesReader(
            this.bitrix,
            this.logger,
            this.taskStore,
        ).read(portal, bounds, userIds);
        const candidates = found.byUser;
        const all = [...candidates.values()].flat();
        const history = await new DigestTaskHistoryReader(
            this.bitrix,
            this.cache,
            portal.domain,
            this.logger,
        ).read(
            all
                .filter(task => needsDigestTaskHistory(task, bounds.d0))
                .map(task => ({ taskId: task.id, changedAt: task.changedAt })),
        );
        if (stats) {
            stats.tasks += all.length;
            stats.history += history.calls;
            addDigestTasksSource(stats, found.source);
        }
        return userIds.map(userId =>
            buildDigestTasksPartition({
                userId,
                candidates: candidates.get(userId) ?? [],
                history,
                bounds,
                pagesTruncated: found.truncatedUserIds.includes(String(userId)),
                textless: found.textless,
            }),
        );
    }

    /** Кэш недоступен — все промахи (партиции соберутся заново). */
    private async readPartitions(
        domain: string,
        date: IsoDate,
        userIds: readonly number[],
        freshSince?: number,
    ): Promise<(DigestTasksUserPartition | null)[]> {
        try {
            const cached = await this.cache.getMany<DigestTasksUserPartition>(
                domain,
                userIds.map(userId => buildDigestTasksKey(date, userId)),
            );
            return cached.map(partition =>
                partition && isBuiltBefore(partition.computedAt, freshSince)
                    ? null
                    : partition,
            );
        } catch (error) {
            this.logger.warn(
                `[${domain}] кэш задач дня не прочитан: ${(error as Error).message}`,
            );
            return userIds.map(() => null);
        }
    }
}

function partitionEntry(
    partition: DigestTasksUserPartition,
    bounds: DigestTasksBounds,
    keepToday: boolean,
): DigestCacheEntry {
    return {
        key: buildDigestTasksKey(partition.date, partition.userId),
        data: partition,
        ttlSeconds: ttlForDigestTasks(bounds, partition.truncated, keepToday),
        group: KPI_DIGEST_CACHE_GROUPS.TASKS,
    };
}

/** Предупреждения дайджеста по обрезанным партициям (без тихой обрезки). */
export function digestTasksWarnings(day: DigestTasksDay): string[] {
    const partitions = Object.values(day.byUser);
    const warnings: string[] = [];
    if (partitions.some(partition => partition.historyMissing > 0)) {
        warnings.push(KPI_DIGEST_TASKS_WARNINGS.HISTORY_TRUNCATED);
    }
    if (partitions.some(partition => partition.pagesTruncated)) {
        warnings.push(KPI_DIGEST_TASKS_WARNINGS.PAGES_TRUNCATED);
    }
    return warnings;
}
