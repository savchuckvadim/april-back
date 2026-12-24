import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '@lib/core/prisma';
import { KPI_TASK_SYNC_STATUS } from '../constants/kpi-task-store.const';
import type {
    KpiTaskSyncState,
    KpiTaskSyncWrite,
} from '../types/kpi-task-sync.type';
import { syncWriteData, toSyncState } from './kpi-task-sync.state';

/**
 * Состояние загрузки задач портала (kpi_task_sync): одна строка на портал.
 * Только Prisma; что и когда писать (курсор, отметки проходов), решает
 * проход загрузки.
 */
@Injectable()
export class KpiTaskSyncRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** Состояние портала; загрузки ещё не было — null. */
    async find(portalId: bigint): Promise<KpiTaskSyncState | null> {
        const row = await this.prisma.kpiTaskSync.findUnique({
            where: { portalId },
        });
        return row ? toSyncState(row) : null;
    }

    /**
     * Записать состояние (создать строку или обновить): статус и момент
     * записи — всегда, остальные поля — только переданные.
     */
    async write(
        portalId: bigint,
        write: KpiTaskSyncWrite,
        now: Date = new Date(),
    ): Promise<void> {
        const data = syncWriteData(write, now);
        await this.prisma.kpiTaskSync.upsert({
            where: { portalId },
            create: { id: randomUUID(), portalId, createdAt: now, ...data },
            update: data,
        });
    }

    /** Начало прохода: статус «идёт», прежняя ошибка и отметки не трогаются. */
    async markLoading(portalId: bigint, now: Date = new Date()): Promise<void> {
        await this.write(
            portalId,
            { status: KPI_TASK_SYNC_STATUS.loading },
            now,
        );
    }

    /** Сбой прохода: статус и текст ошибки; курсор и отметки не трогаются. */
    async markError(
        portalId: bigint,
        error: string,
        now: Date = new Date(),
    ): Promise<void> {
        await this.write(
            portalId,
            { status: KPI_TASK_SYNC_STATUS.error, error },
            now,
        );
    }
}
