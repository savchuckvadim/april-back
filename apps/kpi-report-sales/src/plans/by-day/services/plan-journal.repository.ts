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
 * Строку журнала уже применил (удалил) кто-то другой — транзакция
 * откатилась, нормы этой строки не созданы. Так бывает, если у
 * применявшего истёк замок зеркала и строку взял другой процесс.
 */
export class PlanJournalRowGoneError extends Error {
    constructor(rowIds: readonly bigint[]) {
        super(
            `Строки журнала планов ${rowIds.join(', ')} уже применены другим процессом — нормы не созданы`,
        );
        this.name = 'PlanJournalRowGoneError';
    }
}

/**
 * Журнал сохранений старым окном планов — строки-сентинели report_settings
 * (bxUserId -3), КАЖДОЕ сохранение — своя строка: запись — одна вставка,
 * без read-modify-write и гонок между процессами. Применение строки —
 * ОДНА интерактивная транзакция: сначала удаление строки (берёт блокировку
 * строки), и только если удалена именно она — создание её норм; строку
 * уже удалил другой процесс (истёк замок зеркала) — откат и
 * `PlanJournalRowGoneError`, дублей норм нет. Повтор после сбоя тоже не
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
     * Удаление строки (строк) журнала и её нормы — одной интерактивной
     * транзакцией: удалено меньше строк, чем просили (их уже применил
     * другой процесс), — откат без норм и `PlanJournalRowGoneError`.
     * Возвращает число созданных норм.
     */
    async apply(
        portalId: bigint,
        drafts: readonly PlanNormDraft[],
        rowIds: readonly bigint[],
        now: Date,
    ): Promise<number> {
        const ids = [...new Set(rowIds)];
        return this.prisma.$transaction(async tx => {
            const { count: cleared } = await tx.report_settings.deleteMany({
                where: { ...this.where(portalId), id: { in: ids } },
            });
            if (cleared !== ids.length) {
                throw new PlanJournalRowGoneError(ids);
            }
            if (!drafts.length) return 0;
            const { count } = await tx.kpiPlanNorm.createMany({
                data: drafts.map(draft =>
                    toNormCreateData(portalId, draft, now),
                ),
            });
            return count;
        });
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
