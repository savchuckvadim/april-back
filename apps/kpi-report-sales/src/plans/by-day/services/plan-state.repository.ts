import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/core/prisma/prisma.service';
import {
    PLAN_STATE_SENTINEL_BX_USER_ID,
    PLAN_STATE_VERSION,
} from '../constants/plan-days.const';

/** Первый перенос полей пользователя в нормы (строка bxUserId = -1). */
export interface PlanSyncState {
    /** Когда был первый перенос; null — ещё не было (или сброшен). */
    importedAt: string | null;
    importNorms: number;
    importUsers: number;
}

export const EMPTY_PLAN_SYNC_STATE: PlanSyncState = Object.freeze({
    importedAt: null,
    importNorms: 0,
    importUsers: 0,
});

const textOf = (value: unknown): string | null =>
    typeof value === 'string' && value !== '' ? value : null;

const countOf = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;

/** JSON строки → состояние переноса; чужие и битые поля — пусто. */
export function toSyncState(raw: Record<string, unknown>): PlanSyncState {
    return {
        importedAt: textOf(raw.importedAt),
        importNorms: countOf(raw.importNorms),
        importUsers: countOf(raw.importUsers),
    };
}

/**
 * Отметка первого переноса полей пользователя в нормы — строка-сентинел
 * report_settings (bxUserId -1), отдельно от конфига планов (bxUserId 0):
 * чужой JSON никто не переписывает. Таблица без unique-индекса —
 * find-then-update, как у конфига планов.
 */
@Injectable()
export class PlanStateRepository {
    private readonly logger = new Logger(PlanStateRepository.name);

    constructor(private readonly prisma: PrismaService) {}

    async readSync(portalId: bigint): Promise<PlanSyncState> {
        const row = await this.findRow(portalId);
        if (!row?.other) return { ...EMPTY_PLAN_SYNC_STATE };
        try {
            const parsed: unknown = JSON.parse(row.other);
            return parsed && typeof parsed === 'object'
                ? toSyncState(parsed as Record<string, unknown>)
                : { ...EMPTY_PLAN_SYNC_STATE };
        } catch {
            this.logger.warn(
                `Битая отметка переноса планов (портал ${portalId}) — переноса не было`,
            );
            return { ...EMPTY_PLAN_SYNC_STATE };
        }
    }

    async writeSync(
        portalId: bigint,
        domain: string,
        state: PlanSyncState,
    ): Promise<void> {
        const other = JSON.stringify({ version: PLAN_STATE_VERSION, ...state });
        const row = await this.findRow(portalId);
        const now = new Date();
        if (row) {
            await this.prisma.report_settings.update({
                where: { id: row.id },
                data: { other, updated_at: now },
            });
            return;
        }
        await this.prisma.report_settings.create({
            data: {
                domain,
                portalId: Number(portalId),
                bxUserId: PLAN_STATE_SENTINEL_BX_USER_ID.sync,
                other,
                created_at: now,
                updated_at: now,
            },
        });
    }

    private findRow(portalId: bigint) {
        return this.prisma.report_settings.findFirst({
            where: {
                portalId: Number(portalId),
                bxUserId: PLAN_STATE_SENTINEL_BX_USER_ID.sync,
            },
        });
    }
}
