import { Logger } from '@nestjs/common';
import { BitrixBaseApi } from '@lib/bitrix';
import { PBXService } from '@/modules/pbx';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { buildReportUsersKey, ReportResultCacheService } from '../../report';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type { KpiTasksBitrix } from '../../report';
import {
    KPI_DIGEST_CACHE_APP,
    KPI_DIGEST_CACHE_GROUPS,
    KPI_DIGEST_OPEN_DAY_TTL_SECONDS,
    KPI_DIGEST_RESULT_TTL_SECONDS,
} from '../constants/digest.const';
import type { KpiDigestFiltersDto } from '../dto/digest-request.dto';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import {
    buildDigestCallsKey,
    buildDigestDayKey,
    buildDigestPlannedKey,
    buildDigestPresentationsKey,
    buildDigestResultKey,
} from '../cache/digest-cache-key.util';
import {
    assembleDigest,
    digestPortalUserIds,
    requestedUsers,
} from '../lib/digest-assemble.util';
import {
    resolveDigestDealFields,
    type DigestDealFields,
} from '../lib/digest-deal-fields.util';
import { DigestPresentationsLoader } from './digest-presentations.loader';
import type { DigestPresentationsPartition } from '../types/digest-presentations.type';
import {
    DigestListFields,
    resolveDigestListFields,
} from '../lib/digest-list-fields.util';
import { assertIsoDate, ttlForDigestDay } from '../lib/digest-period.util';
import type {
    DigestCallsPartition,
    DigestDayPartition,
    DigestOverdueSnapshot,
    DigestPlannedPartition,
} from '../types/digest-partition.type';
import { DigestOverdueTasksLoader } from './digest-overdue-tasks.loader';
import { DigestPartitionsBuilder } from './digest-partitions.builder';

export interface DigestGenerateOptions {
    /** Обойти чтение партиций и конверта (запись — всегда, write-through). */
    forceRefresh?: boolean;
    /** «Сейчас» для TTL закрытого/открытого дня (тесты). */
    now?: Date;
}

/**
 * Дневной дайджест ОП: три партиции дня по всему порталу (события списка
 * sales_kpi, «запланировано на начало дня», фактические звонки) →
 * редукция по сотрудникам → ответ по запрошенной выборке + сводка по всем.
 *
 * Партиции не зависят от состава сотрудников: любой фильтр отчёта
 * собирается из тех же трёх записей кэша. Звонки — fail-open (warning,
 * calls: null): недоступная телефония не должна прятать события дня.
 * «Просрочено» — снимок задач (DigestOverdueTasksLoader), вне партиций.
 *
 * НЕ Injectable: `new DigestUseCase()` + init(domain, pbx, …) per-domain
 * (правило CLAUDE.md про race condition инстансов битрикса).
 */
export class DigestUseCase {
    private readonly logger = new Logger(DigestUseCase.name);
    private domain: string;
    private api: BitrixBaseApi;
    private bitrix: KpiTasksBitrix;
    private portalModel: PortalModel;
    private fields: DigestListFields;
    private dealFields: DigestDealFields;
    private partitions: DigestPartitionCacheService;
    private results?: ReportResultCacheService;

    async init(
        domain: string,
        pbx: PBXService,
        partitions: DigestPartitionCacheService,
        results?: ReportResultCacheService,
    ): Promise<void> {
        const { portal, PortalModel, bitrix } = await pbx.init(domain);
        if (!portal) throw new Error('Portal not found');
        this.domain = domain;
        this.api = bitrix.api;
        this.bitrix = bitrix;
        this.portalModel = PortalModel;
        this.partitions = partitions;
        this.results = results;
        this.fields = resolveDigestListFields(PortalModel);
        this.dealFields = resolveDigestDealFields(PortalModel);
    }

    async generate(
        filters: KpiDigestFiltersDto,
        options: DigestGenerateOptions = {},
    ): Promise<KpiDigestReportDto> {
        const date = assertIsoDate(filters.date);
        const now = options.now ?? new Date();
        const force = options.forceRefresh === true;
        const warnings: string[] = [];

        const day = await this.partition<DigestDayPartition>(
            buildDigestDayKey(date),
            KPI_DIGEST_CACHE_GROUPS.DAY,
            date,
            now,
            force,
            () => this.builder().buildDay(date),
        );
        const planned = await this.partition<DigestPlannedPartition>(
            buildDigestPlannedKey(date),
            KPI_DIGEST_CACHE_GROUPS.PLANNED,
            date,
            now,
            force,
            () => this.builder().buildPlanned(date, warnings),
        );
        const calls = await this.loadCallsPartition(date, now, force, warnings);
        const presentations = await this.loadPresentationsPartition(
            date,
            now,
            force,
            warnings,
        );

        const overdue = await this.loadOverdue(
            date,
            filters,
            [day, planned],
            { now, force },
            warnings,
        );

        const report = assembleDigest({
            date,
            departament: filters.departament,
            day,
            planned,
            calls,
            presentations,
            overdue,
            catalog: this.fields.catalog,
            listId: this.fields.listId,
            warnings,
            generatedAt: new Date().toISOString(),
        });
        await this.writeResult(date, filters, report);
        return report;
    }

    /** Партиция из кэша либо сборка + write-through (truncated — короткий TTL). */
    private async partition<T extends { truncated: boolean }>(
        key: string,
        group: string,
        date: IsoDate,
        now: Date,
        force: boolean,
        build: () => Promise<T>,
    ): Promise<T> {
        if (!force) {
            const cached = await this.partitions.get<T>(this.domain, key);
            if (cached) return cached;
        }
        const built = await build();
        await this.partitions.set(
            this.domain,
            key,
            built,
            built.truncated
                ? KPI_DIGEST_OPEN_DAY_TTL_SECONDS
                : ttlForDigestDay(date, now),
            group,
        );
        return built;
    }

    /** Звонки дня по всему порталу; недоступность телефонии — warning, не ошибка. */
    private async loadCallsPartition(
        date: IsoDate,
        now: Date,
        force: boolean,
        warnings: string[],
    ): Promise<DigestCallsPartition | null> {
        try {
            return await this.partition<DigestCallsPartition>(
                buildDigestCallsKey(date),
                KPI_DIGEST_CACHE_GROUPS.CALLS,
                date,
                now,
                force,
                () => this.builder().buildCalls(date),
            );
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `[${this.domain}] звонки за ${date} недоступны: ${message}`,
            );
            warnings.push(
                `Фактические звонки за ${date} недоступны: ${message}`,
            );
            return null;
        }
    }

    /**
     * Презентации и продажи дня (сделки) — fail-open: недоступные сделки не
     * должны прятать события дня (warning + presentations: null).
     */
    private async loadPresentationsPartition(
        date: IsoDate,
        now: Date,
        force: boolean,
        warnings: string[],
    ): Promise<DigestPresentationsPartition | null> {
        try {
            return await this.partition<DigestPresentationsPartition>(
                buildDigestPresentationsKey(date),
                KPI_DIGEST_CACHE_GROUPS.PRESENTATIONS,
                date,
                now,
                force,
                () =>
                    new DigestPresentationsLoader(
                        this.api,
                        this.dealFields,
                    ).load(date),
            );
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `[${this.domain}] презентации за ${date} недоступны: ${message}`,
            );
            warnings.push(
                `Презентации и продажи за ${date} недоступны: ${message}`,
            );
            return null;
        }
    }

    private builder(): DigestPartitionsBuilder {
        return new DigestPartitionsBuilder(
            this.api,
            this.fields,
            this.domain,
            this.logger,
        );
    }

    /** «Просрочено сейчас» по запрошенным и всем ответственным дня. */
    private async loadOverdue(
        date: IsoDate,
        filters: KpiDigestFiltersDto,
        [day, planned]: [DigestDayPartition, DigestPlannedPartition],
        { now, force }: { now: Date; force: boolean },
        warnings: string[],
    ): Promise<DigestOverdueSnapshot | null> {
        const userIds = [
            ...new Set([
                ...requestedUsers(filters.departament).map(user => user.id),
                ...digestPortalUserIds(day, planned).map(Number),
            ]),
        ];
        return new DigestOverdueTasksLoader(
            this.bitrix,
            () => ({
                domain: this.domain,
                timezone: this.portalModel.getTimezone(),
                taskGroupId: this.portalModel.getConfiguredSalesTaskGroupId(),
            }),
            this.partitions,
            this.logger,
        ).loadForDay(date, userIds, { now, force }, warnings);
    }

    /** Write-through конверта результата по выборке (воркер, снапшот). */
    private async writeResult(
        date: IsoDate,
        filters: KpiDigestFiltersDto,
        report: KpiDigestReportDto,
    ): Promise<void> {
        if (!this.results) return;
        const usersKey = buildReportUsersKey(
            filters.departament.map(user => user.ID),
        );
        await this.results.setReady(
            KPI_DIGEST_CACHE_APP,
            this.domain,
            buildDigestResultKey(date, usersKey),
            report,
            KPI_DIGEST_RESULT_TTL_SECONDS,
        );
    }
}
