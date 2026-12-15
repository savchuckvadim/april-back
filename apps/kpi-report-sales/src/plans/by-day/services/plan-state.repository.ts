import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/core/prisma/prisma.service';
import {
    PLAN_STATE_SENTINEL_BX_USER_ID,
    PLAN_STATE_VERSION,
} from '../constants/plan-days.const';

/** Перенос и сверка полей пользователя с нормами (строка bxUserId = -1). */
export interface PlanSyncState {
    /** Когда был разовый перенос; null — ещё не было. */
    importedAt: string | null;
    importNorms: number;
    importUsers: number;
    /** Когда последний раз сверяли поля с нормами. */
    reconciledAt: string | null;
    /**
     * Момент сохранения настроек kpi-sales портала, при котором сделана
     * последняя сверка: настройки сохраняли позже (могли выключить и снова
     * включить планы по дням) — первое обращение сверяет поля заново.
     */
    reconciledSettingsAt: string | null;
}

/** Зеркало в поля пользователя (строка bxUserId = -2). */
export interface PlanMirrorState {
    /** Месяц YYYY-MM последней удачной записи зеркала. */
    lastMirrorMonth: string | null;
    /** Когда запись зеркала окончательно не удалась (после повторов). */
    mirrorFailedAt: string | null;
}

type StateSlot = keyof typeof PLAN_STATE_SENTINEL_BX_USER_ID;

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
        reconciledAt: textOf(raw.reconciledAt),
        reconciledSettingsAt: textOf(raw.reconciledSettingsAt),
    };
}

/** JSON строки → состояние зеркала. */
export function toMirrorState(raw: Record<string, unknown>): PlanMirrorState {
    return {
        lastMirrorMonth: textOf(raw.lastMirrorMonth),
        mirrorFailedAt: textOf(raw.mirrorFailedAt),
    };
}

/**
 * Состояние планов по дням портала — строки-сентинели report_settings
 * (bxUserId -1 и -2), отдельно от конфига планов (bxUserId 0): у переноса
 * и сверки своя строка, у зеркала своя, чужой JSON никто не переписывает.
 * Таблица без unique-индекса — find-then-update, как у конфига планов.
 */
@Injectable()
export class PlanStateRepository {
    private readonly logger = new Logger(PlanStateRepository.name);

    constructor(private readonly prisma: PrismaService) {}

    async readSync(portalId: bigint): Promise<PlanSyncState> {
        return toSyncState(await this.read(portalId, 'sync'));
    }

    async writeSync(
        portalId: bigint,
        domain: string,
        state: PlanSyncState,
    ): Promise<void> {
        await this.write(portalId, domain, 'sync', state);
    }

    async readMirror(portalId: bigint): Promise<PlanMirrorState> {
        return toMirrorState(await this.read(portalId, 'mirror'));
    }

    async writeMirror(
        portalId: bigint,
        domain: string,
        patch: Partial<PlanMirrorState>,
    ): Promise<void> {
        const current = await this.readMirror(portalId);
        await this.write(portalId, domain, 'mirror', { ...current, ...patch });
    }

    private async read(
        portalId: bigint,
        slot: StateSlot,
    ): Promise<Record<string, unknown>> {
        const row = await this.findRow(portalId, slot);
        if (!row?.other) return {};
        try {
            const parsed: unknown = JSON.parse(row.other);
            return parsed && typeof parsed === 'object'
                ? (parsed as Record<string, unknown>)
                : {};
        } catch {
            this.logger.warn(
                `Битое состояние планов по дням (портал ${portalId}, ${slot}) — пустое`,
            );
            return {};
        }
    }

    private async write(
        portalId: bigint,
        domain: string,
        slot: StateSlot,
        state: PlanSyncState | PlanMirrorState,
    ): Promise<void> {
        const other = JSON.stringify({ version: PLAN_STATE_VERSION, ...state });
        const row = await this.findRow(portalId, slot);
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
                bxUserId: PLAN_STATE_SENTINEL_BX_USER_ID[slot],
                other,
                created_at: now,
                updated_at: now,
            },
        });
    }

    private findRow(portalId: bigint, slot: StateSlot) {
        return this.prisma.report_settings.findFirst({
            where: {
                portalId: Number(portalId),
                bxUserId: PLAN_STATE_SENTINEL_BX_USER_ID[slot],
            },
        });
    }
}
