import { Injectable } from '@nestjs/common';
import { PrismaService } from '@lib/core/prisma';
import { chunked } from '@lib/kpi-day-store';
import type { Prisma } from 'generated/prisma';
import {
    KPI_TASK_FACT_SCAN_PAGE,
    KPI_TASK_FACT_TX_MAX_WAIT_MS,
    KPI_TASK_FACT_TX_TIMEOUT_MS,
    KPI_TASK_FACT_WRITE_CHUNK,
} from '../constants/kpi-task-store.const';
import type {
    KpiTaskFactQuery,
    KpiTaskFactRow,
    KpiTaskFactStats,
    KpiTaskWriteResult,
} from '../types/kpi-task-fact.type';
import {
    FACT_SELECT,
    toCreateRow,
    toRow,
    toUpdateData,
    toWritten,
    type KpiTaskFactWritten,
} from './kpi-task-fact.rows';
import { factQueryWhere, OPEN_TASK_WHERE } from './kpi-task-fact.where';
import {
    planFactWrite,
    uniqueByTask,
    type KpiTaskFactWritePlan,
} from './kpi-task-fact.write-plan';

/** Ключ строки при обходе портала. */
interface ScannedFact {
    taskId: bigint;
    groupId: number | null;
}

/** Как удалять «всё, кроме увиденного» после полной перечитки. */
export interface KpiTaskDeleteExceptSeenOptions {
    /** Группа прохода: строки другой группы удаляются, даже если увидены. */
    groupId: number;
    /**
     * Разрешить пустой список увиденных (в группе действительно нет задач).
     * Без флага пустой проход — ошибка: иначе сбойная выгрузка стёрла бы
     * всё хранилище портала.
     */
    allowEmptySeen?: boolean;
}

/**
 * Строки хранилища задач группы обзвона (kpi_task_facts). Только Prisma,
 * без Битрикса: что писать и что удалять, решает проход загрузки.
 * Запись никогда не удаляет — удаление только явными вызовами
 * (`deleteByTaskIds`, `deleteExceptSeen`).
 */
@Injectable()
export class KpiTaskFactRepository {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * Upsert по (портал, taskId) по разнице: пачками до 1000 строк, каждая
     * пачка — одной транзакцией (взять лежащие строки пачки, вставить
     * новые, обновить изменившиеся). Неизменённые не трогаются, их syncedAt
     * не меняется.
     */
    async upsertMany(
        portalId: bigint,
        rows: readonly KpiTaskFactRow[],
        syncedAt: Date = new Date(),
    ): Promise<KpiTaskWriteResult> {
        const { unique, duplicates } = uniqueByTask(rows);
        const result: KpiTaskWriteResult = {
            inserted: 0,
            updated: 0,
            unchanged: 0,
            duplicates,
        };
        const written = unique.map(toWritten);
        for (const chunk of chunked(written, KPI_TASK_FACT_WRITE_CHUNK)) {
            const plan = await this.writeChunk(portalId, chunk, syncedAt);
            result.inserted += plan.insert.length;
            result.updated += plan.update.length;
            result.unchanged += plan.unchanged;
        }
        return result;
    }

    /** Удалить строки задач портала по id (кусками); вернуть, сколько удалено. */
    async deleteByTaskIds(
        portalId: bigint,
        taskIds: readonly number[],
    ): Promise<number> {
        const ids = [...new Set(taskIds)].map(id => BigInt(id));
        return this.deleteKeys(portalId, ids);
    }

    /**
     * После УСПЕШНОЙ полной перечитки: удалить строки портала, которых не
     * было в проходе, и строки чужой группы. Только явным вызовом прохода
     * (запись сама ничего не удаляет). Вернуть, сколько удалено.
     */
    async deleteExceptSeen(
        portalId: bigint,
        seenTaskIds: ReadonlySet<number>,
        options: KpiTaskDeleteExceptSeenOptions,
    ): Promise<number> {
        if (!seenTaskIds.size && options.allowEmptySeen !== true) {
            throw new Error(
                'Полная перечитка не увидела ни одной задачи — строки хранилища не удаляются',
            );
        }
        const stale = (await this.scan(portalId, {}))
            .filter(
                row =>
                    !seenTaskIds.has(Number(row.taskId)) ||
                    row.groupId !== options.groupId,
            )
            .map(row => row.taskId);
        return this.deleteKeys(portalId, stale);
    }

    /** id открытых задач портала в базе — перечитке открытых (по возрастанию). */
    async listOpenTaskIds(portalId: bigint): Promise<number[]> {
        return (await this.scan(portalId, OPEN_TASK_WHERE)).map(row =>
            Number(row.taskId),
        );
    }

    /**
     * Строки выборки потребителя (отчёт, задачи дня, прогрев истории) по
     * возрастанию id. Выборок нет или ответственных пусто — без запроса.
     */
    async findInRanges(query: KpiTaskFactQuery): Promise<KpiTaskFactRow[]> {
        const where = factQueryWhere(query);
        if (!where) return [];
        const rows = await this.prisma.kpiTaskFact.findMany({
            where,
            select: FACT_SELECT,
            orderBy: { taskId: 'asc' },
        });
        return rows.map(toRow);
    }

    /**
     * Число задач выборки по ответственным («просрочено сейчас», снимок
     * для Google-таблицы); строки без ответственного не считаются.
     */
    async countByResponsible(
        query: KpiTaskFactQuery,
    ): Promise<Map<number, number>> {
        const where = factQueryWhere(query);
        if (!where) return new Map();
        const groups = await this.prisma.kpiTaskFact.groupBy({
            by: ['responsibleId'],
            where,
            _count: { _all: true },
        });
        const counts = new Map<number, number>();
        for (const group of groups) {
            if (group.responsibleId !== null) {
                counts.set(group.responsibleId, group._count._all);
            }
        }
        return counts;
    }

    /** Сколько строк портала лежит в базе (rows_count после прохода). */
    async countRows(portalId: bigint): Promise<number> {
        return this.prisma.kpiTaskFact.count({ where: { portalId } });
    }

    /** Строк портала, открытых и открытых со сроком раньше now — для админки. */
    async stats(portalId: bigint, now: Date): Promise<KpiTaskFactStats> {
        const [rows, open, overdueNow] = await Promise.all([
            this.countRows(portalId),
            this.prisma.kpiTaskFact.count({
                where: { portalId, ...OPEN_TASK_WHERE },
            }),
            this.prisma.kpiTaskFact.count({
                where: {
                    portalId,
                    ...OPEN_TASK_WHERE,
                    deadlineAt: { lt: now },
                },
            }),
        ]);
        return { rows, open, overdueNow };
    }

    /** Одна пачка: лежащие строки → план → вставка и обновления в транзакции. */
    private async writeChunk(
        portalId: bigint,
        chunk: readonly KpiTaskFactWritten[],
        syncedAt: Date,
    ): Promise<KpiTaskFactWritePlan> {
        return this.prisma.$transaction(
            async tx => {
                const stored = await tx.kpiTaskFact.findMany({
                    where: {
                        portalId,
                        taskId: { in: chunk.map(row => row.taskId) },
                    },
                    select: FACT_SELECT,
                });
                const plan = planFactWrite(chunk, stored);
                if (plan.insert.length) {
                    // skipDuplicates: строку мог вставить соседний проход
                    // между чтением и вставкой — не валим пачку.
                    await tx.kpiTaskFact.createMany({
                        data: plan.insert.map(row =>
                            toCreateRow(portalId, row, syncedAt),
                        ),
                        skipDuplicates: true,
                    });
                }
                for (const row of plan.update) {
                    await tx.kpiTaskFact.update({
                        where: {
                            portalId_taskId: { portalId, taskId: row.taskId },
                        },
                        data: toUpdateData(row, syncedAt),
                    });
                }
                return plan;
            },
            {
                timeout: KPI_TASK_FACT_TX_TIMEOUT_MS,
                maxWait: KPI_TASK_FACT_TX_MAX_WAIT_MS,
            },
        );
    }

    /** Удалить строки портала по ключам кусками; вернуть, сколько удалено. */
    private async deleteKeys(
        portalId: bigint,
        taskIds: readonly bigint[],
    ): Promise<number> {
        let deleted = 0;
        for (const ids of chunked(taskIds, KPI_TASK_FACT_WRITE_CHUNK)) {
            const { count } = await this.prisma.kpiTaskFact.deleteMany({
                where: { portalId, taskId: { in: [...ids] } },
            });
            deleted += count;
        }
        return deleted;
    }

    /**
     * Ключи строк портала (с условием) по возрастанию id страницами — без
     * одного огромного ответа на десятки тысяч строк.
     */
    private async scan(
        portalId: bigint,
        where: Prisma.KpiTaskFactWhereInput,
    ): Promise<ScannedFact[]> {
        const result: ScannedFact[] = [];
        let after: bigint | null = null;
        for (;;) {
            const page: ScannedFact[] = await this.prisma.kpiTaskFact.findMany({
                where: {
                    ...where,
                    portalId,
                    ...(after === null ? {} : { taskId: { gt: after } }),
                },
                select: { taskId: true, groupId: true },
                orderBy: { taskId: 'asc' },
                take: KPI_TASK_FACT_SCAN_PAGE,
            });
            result.push(...page);
            const last = page[page.length - 1];
            if (page.length < KPI_TASK_FACT_SCAN_PAGE || !last) return result;
            after = last.taskId;
        }
    }
}
