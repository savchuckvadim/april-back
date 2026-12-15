import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@/core/prisma/prisma.service';
import {
    PLAN_CONFIG_SENTINEL_BX_USER_ID,
    PLAN_INDICATORS,
    PLAN_PERIOD_TYPE,
    PLANS_CONFIG_VERSION,
} from '../constants/plan-indicators.const';
import {
    PlanIndicatorConfigDto,
    PlansConfigDto,
} from '../dto/plans-config.dto';

/**
 * Отметка разового переноса полей пользователя в нормы планов по дням
 * (настройка report_plans_by_day): есть — перенос уже был, повторно поля
 * не читаются и нормы не дублируются.
 */
export interface PlansByDayImportMark {
    importedAt: string;
    /** Сколько норм создано переносом. */
    norms: number;
    /** У скольких сотрудников были значения в полях. */
    users: number;
}

/** Envelope конфига в свободной колонке report_settings.other. */
interface PlansConfigEnvelope {
    version: number;
    updatedAt: string;
    config: PlansConfigDto;
    byDayImport?: PlansByDayImportMark;
}

/**
 * Портальный конфиг планов: строка-сентинел report_settings
 * (portalId, bxUserId=0) — реальные Bitrix id ≥ 1, коллизий с user-строками
 * ui-settings нет. Versioned envelope в LongText `other` (без миграций,
 * durable — паттерн ui-settings). Таблица без unique-индекса —
 * find-then-update, как в report-settings.service. В том же envelope —
 * отметка переноса полей в нормы планов по дням (сохранение конфига её
 * не стирает).
 */
@Injectable()
export class PlansConfigService {
    private readonly logger = new Logger(PlansConfigService.name);

    constructor(private readonly prisma: PrismaService) {}

    /** Конфиг портала; отсутствует/битый — дефолт (все выключены). */
    async getConfig(domain: string): Promise<PlansConfigDto> {
        const portal = await this.findPortal(domain);
        const row = await this.findRow(portal.id);
        const stored = this.parseEnvelope(row?.other ?? null);
        return this.normalize(stored?.config ?? null);
    }

    /**
     * Сохраняет конфиг (создаёт/обновляет строку-сентинел). Показатель,
     * которого нет в запросе (скрыт у портала настройкой вида отчёта),
     * сохраняет прежнее значение, а не сбрасывается.
     */
    async saveConfig(
        domain: string,
        config: PlansConfigDto,
    ): Promise<PlansConfigDto> {
        const portal = await this.findPortal(domain);
        const existing = await this.findRow(portal.id);
        const stored = this.parseEnvelope(existing?.other ?? null);
        const normalized = this.normalize(config, stored?.config ?? null);
        // Отметка переноса в нормы переживает сохранение конфига: иначе
        // следующее чтение планов по дням перенесло бы поля повторно.
        await this.writeEnvelope(domain, portal.id, existing?.id ?? null, {
            version: PLANS_CONFIG_VERSION,
            updatedAt: new Date().toISOString(),
            config: normalized,
            ...(stored?.byDayImport ? { byDayImport: stored.byDayImport } : {}),
        });
        this.logger.log(
            `Конфиг планов сохранён (${domain}): ` +
                `${normalized.indicators.filter(i => i.enabled).length} включено`,
        );
        return normalized;
    }

    /** Отметка переноса полей в нормы планов по дням; не было — null. */
    async getByDayImport(domain: string): Promise<PlansByDayImportMark | null> {
        const portal = await this.findPortal(domain);
        const row = await this.findRow(portal.id);
        return this.parseEnvelope(row?.other ?? null)?.byDayImport ?? null;
    }

    /** Записать отметку переноса; конфиг портала не меняется. */
    async markByDayImport(
        domain: string,
        mark: PlansByDayImportMark,
    ): Promise<void> {
        const portal = await this.findPortal(domain);
        const row = await this.findRow(portal.id);
        const stored = this.parseEnvelope(row?.other ?? null);
        await this.writeEnvelope(domain, portal.id, row?.id ?? null, {
            version: PLANS_CONFIG_VERSION,
            updatedAt: stored?.updatedAt ?? new Date().toISOString(),
            config: this.normalize(stored?.config ?? null),
            byDayImport: mark,
        });
    }

    /**
     * Нормализация к полному каталогу: каждый показатель ровно один раз
     * (недостающие — из прежнего конфига, иначе дефолт «выключен, месяц»;
     * чужие коды отброшены).
     */
    private normalize(
        config: PlansConfigDto | null,
        previous: PlansConfigDto | null = null,
    ): PlansConfigDto {
        const byCode = new Map<string, PlanIndicatorConfigDto>([
            ...(previous?.indicators ?? []).map(
                item => [item.code, item] as const,
            ),
            ...(config?.indicators ?? []).map(
                item => [item.code, item] as const,
            ),
        ]);
        return {
            version: PLANS_CONFIG_VERSION,
            indicators: PLAN_INDICATORS.map(indicator => {
                const stored = byCode.get(indicator.code);
                return {
                    code: indicator.code,
                    enabled: stored?.enabled ?? false,
                    customName: stored?.customName ?? null,
                    periodType: stored?.periodType ?? PLAN_PERIOD_TYPE.month,
                };
            }),
        };
    }

    private parseEnvelope(raw: string | null): PlansConfigEnvelope | null {
        if (!raw) return null;
        try {
            return JSON.parse(raw) as PlansConfigEnvelope;
        } catch {
            this.logger.warn('Битый envelope конфига планов — дефолт');
            return null;
        }
    }

    private findRow(portalId: bigint) {
        return this.prisma.report_settings.findFirst({
            where: {
                portalId: Number(portalId),
                bxUserId: PLAN_CONFIG_SENTINEL_BX_USER_ID,
            },
        });
    }

    private async writeEnvelope(
        domain: string,
        portalId: bigint,
        rowId: bigint | null,
        envelope: PlansConfigEnvelope,
    ): Promise<void> {
        const other = JSON.stringify(envelope);
        if (rowId !== null) {
            await this.prisma.report_settings.update({
                where: { id: rowId },
                data: { other, updated_at: new Date() },
            });
            return;
        }
        await this.prisma.report_settings.create({
            data: {
                domain,
                portalId: Number(portalId),
                bxUserId: PLAN_CONFIG_SENTINEL_BX_USER_ID,
                other,
                created_at: new Date(),
                updated_at: new Date(),
            },
        });
    }

    private async findPortal(domain: string) {
        const portal = await this.prisma.portal.findFirst({
            where: { domain },
        });
        if (!portal) {
            throw new NotFoundException(`Портал ${domain} не найден`);
        }
        return portal;
    }
}
