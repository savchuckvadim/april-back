import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/core/prisma/prisma.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_STATE_SENTINEL_BX_USER_ID,
    PLAN_STATE_VERSION,
} from '../constants/plan-days.const';
import {
    parseJournalRecord,
    type PlanJournalRecord,
} from '../domain/plan-journal.util';
import type { PlanNormDraft } from '../domain/plan-legacy.util';
import { toNormCreateData } from './plan-days.mapper';

/** Строка журнала: id и запись; битая — null (её удаляют без применения). */
export interface PlanJournalRow {
    id: bigint;
    record: PlanJournalRecord | null;
}

/**
 * Журнал сохранений старым окном планов — строки-сентинели report_settings
 * (bxUserId -3), КАЖДОЕ сохранение — своя строка: запись — одна вставка,
 * без read-modify-write и гонок между процессами. Применение строки
 * создаёт её нормы и удаляет её ОДНОЙ транзакцией: повтор после сбоя не
 * создаёт дублей (строка либо осталась вместе с отсутствием норм, либо
 * удалена вместе с созданием). Битые записи строки (чужой код, сотрудник
 * или значение вне integer-поля) отбрасываются с warn, битая строка
 * целиком — удаляется без применения.
 */
@Injectable()
export class PlanJournalRepository {
    private readonly logger = new Logger(PlanJournalRepository.name);

    constructor(private readonly prisma: PrismaService) {}

    async append(
        portalId: bigint,
        domain: string,
        record: PlanJournalRecord,
    ): Promise<void> {
        const now = new Date();
        await this.prisma.report_settings.create({
            data: {
                domain,
                portalId: Number(portalId),
                bxUserId: PLAN_STATE_SENTINEL_BX_USER_ID.journal,
                other: JSON.stringify({
                    version: PLAN_STATE_VERSION,
                    ...record,
                }),
                created_at: now,
                updated_at: now,
            },
        });
    }

    /** Есть ли что применять (дёшево: один id). */
    async hasPending(portalId: bigint): Promise<boolean> {
        const row = await this.prisma.report_settings.findFirst({
            where: this.where(portalId),
            select: { id: true },
        });
        return row !== null;
    }

    /** Строки журнала в порядке записи. */
    async list(portalId: bigint): Promise<PlanJournalRow[]> {
        const rows = await this.prisma.report_settings.findMany({
            where: this.where(portalId),
            orderBy: { id: 'asc' },
            select: { id: true, other: true },
        });
        return rows.map(row => ({ id: row.id, record: this.parse(row) }));
    }

    /**
     * Нормы строки (строк) журнала и удаление этих строк — одной
     * транзакцией. Возвращает число созданных норм.
     */
    async apply(
        portalId: bigint,
        drafts: readonly PlanNormDraft[],
        rowIds: readonly bigint[],
        now: Date,
    ): Promise<number> {
        const clear = this.prisma.report_settings.deleteMany({
            where: { ...this.where(portalId), id: { in: [...rowIds] } },
        });
        if (!drafts.length) {
            await clear;
            return 0;
        }
        const [created] = await this.prisma.$transaction([
            this.prisma.kpiPlanNorm.createMany({
                data: drafts.map(draft =>
                    toNormCreateData(portalId, draft, now),
                ),
            }),
            clear,
        ]);
        return created.count;
    }

    /** Все ждущие строки журнала портала (сброс отметки переноса). */
    async clear(portalId: bigint): Promise<number> {
        const { count } = await this.prisma.report_settings.deleteMany({
            where: this.where(portalId),
        });
        return count;
    }

    private where(portalId: bigint) {
        return {
            portalId: Number(portalId),
            bxUserId: PLAN_STATE_SENTINEL_BX_USER_ID.journal,
        };
    }

    private parse(row: {
        id: bigint;
        other: string | null;
    }): PlanJournalRecord | null {
        let parsed: ReturnType<typeof parseJournalRecord> = null;
        try {
            parsed = parseJournalRecord(
                JSON.parse(row.other ?? 'null') as unknown,
            );
        } catch {
            parsed = null;
        }
        if (!parsed) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} битая строка журнала планов ${row.id} — удаляется без применения: ${row.other ?? ''}`,
            );
            return null;
        }
        if (parsed.dropped > 0) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} строка журнала планов ${row.id}: битых записей ${parsed.dropped} ` +
                    '(чужой код, сотрудник или значение вне integer-поля) — отброшены, остальные применяются',
            );
        }
        return parsed.record;
    }
}
