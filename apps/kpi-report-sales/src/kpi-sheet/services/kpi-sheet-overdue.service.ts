import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { BxDepartmentStructureService } from '@lib/bx-department';
import {
    KPI_DAY_VALUE_CODE,
    KpiDayStorePortalResolver,
    KpiDayValueRepository,
    shiftIsoDay,
} from '@lib/kpi-day-store';
import { isReportSheetActive } from '@lib/portal-lib/store/app-settings';
import { KPI_SHEET_LOG_TAG, KpiSheetSettingsReader } from '@lib/kpi-sheet';
import { portalHourStart } from '../../day-store/lib/day-store-clock.util';
import { KpiTasksCounter, type KpiTasksBitrix } from '../../report';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import {
    compareTaskStoreCounts,
    KPI_TASK_STORE_CONSUMER,
    KPI_TASK_STORE_REFRESH,
    KpiTaskStoreSource,
    type KpiTaskStoreSourced,
} from '../../task-store/source';
import { SalesRosterReader } from '../../shared/lib/sales-roster.reader';
import { KPI_SHEET_OVERDUE_BATCH_CONTEXT } from '../constants/kpi-sheet-app.const';
import {
    kpiSheetOverdueRanges,
    kpiSheetRosterCounts,
} from '../lib/kpi-sheet-overdue-ranges.util';

/**
 * Снимок «Просрочено на конец дня» для листа: в 23:50 по местному времени
 * портала — сколько у каждого сотрудника отделов продаж ОТКРЫТЫХ задач
 * группы обзвона со сроком раньше конца местного дня (тот же фильтр, что у
 * «просрочено сейчас» дайджеста; граница — начало следующего местного дня,
 * созданные до неё; в фильтр — только `toISOString()`, Z-формат: в batch
 * значения не кодируются). Снимок после конца дня (задержка очереди,
 * догоняющий до 02:00) прибавляет задачи, закрытые уже после конца дня. Число — total одной команды на сотрудника
 * (`KpiTasksCounter`, пачки по 50 последовательно, strict-батч того же
 * инстанса). Нули пишутся: «0» ≠ «снимка не было». Группа обзвона не
 * задана — в Битрикс не ходим, строка в журнал. Только у порталов с
 * включённой записью в таблицу. Битрикс — `pbx.init` внутри вызова.
 * Хранилище задач (режим портала): перед снимком — дочитка, числа — из
 * базы (`on`) или Битрикс со сверкой (`shadow`); база не готова — Битрикс.
 */
/** Чей снимок: портал, день, группа обзвона, ростер, конец дня, момент. */
interface OverdueTarget {
    domain: string;
    day: string;
    groupId: number;
    roster: readonly BXUserDto[];
    dayEnd: Date;
    now: Date;
}

@Injectable()
export class KpiSheetOverdueService {
    private readonly logger = new Logger(KpiSheetOverdueService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly structure: BxDepartmentStructureService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly values: KpiDayValueRepository,
        private readonly settings: KpiSheetSettingsReader,
        private readonly taskStore: KpiTaskStoreSource,
    ) {}

    /** Снять снимок дня; не снимали — null (с причиной в журнале). */
    async snapshot(
        domain: string,
        day: string,
        now: Date = new Date(),
    ): Promise<number | null> {
        if (!isReportSheetActive(await this.settings.forDomain(domain))) {
            this.logger.log(
                `${KPI_SHEET_LOG_TAG} ${domain}: запись в таблицу выключена — снимка просрочек нет`,
            );
            return null;
        }
        const roster = await new SalesRosterReader(this.structure).users(
            domain,
        );
        if (!roster.length) {
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} ${domain}: в отделах продаж нет сотрудников — снимка просрочек нет`,
            );
            return null;
        }
        const { bitrix, PortalModel } = await this.pbx.init(domain);
        const groupId = PortalModel.getConfiguredSalesTaskGroupId();
        if (groupId === undefined) {
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} ${domain}: группа задач обзвона у портала не задана — снимка просрочек за ${day} нет`,
            );
            return null;
        }
        const dayEnd = portalHourStart(domain, shiftIsoDay(day, 1), 0);
        const { value: counts, source } = await this.counts(
            { domain, day, groupId, roster, dayEnd, now },
            bitrix,
        );
        const portalId = await this.portals.requirePortalId(domain);
        const written = await this.values.upsertDay(
            portalId,
            day,
            KPI_DAY_VALUE_CODE.tasksOpenOverdueEod,
            new Map(
                [...counts].map(([userId, count]) => [Number(userId), count]),
            ),
            now,
        );
        this.logger.log(
            `${KPI_SHEET_LOG_TAG} ${domain}: просрочено на конец ${day} — сотрудников ${written}, задач ${[...counts.values()].reduce((sum, count) => sum + count, 0)} (${source})`,
        );
        return written;
    }

    /**
     * Числа снимка: перед ним — дочитка задач (днём тик идёт только в
     * рабочее время, к 23:50 база отстала бы), дальше — по режиму портала.
     */
    private counts(
        target: OverdueTarget,
        bitrix: KpiTasksBitrix,
    ): Promise<KpiTaskStoreSourced<Map<string, number>>> {
        const { domain, day, groupId, roster, dayEnd, now } = target;
        const userIds = roster.map(user => String(user.ID));
        return this.taskStore
            .begin({
                domain,
                groupId,
                refresh: KPI_TASK_STORE_REFRESH.force,
                now,
            })
            .compute(KPI_TASK_STORE_CONSUMER.sheetOverdue, {
                period: day,
                bitrix: () => this.fromBitrix(target, bitrix),
                store: async reads =>
                    kpiSheetRosterCounts(
                        userIds,
                        await reads.counts(
                            userIds.map(Number),
                            kpiSheetOverdueRanges(dayEnd, now),
                        ),
                    ),
                check: (fromBitrix, fromStore) =>
                    compareTaskStoreCounts(fromBitrix, fromStore, { userIds }),
            });
    }

    /** Счётчики Битрикса (total одной команды на сотрудника), как раньше. */
    private async fromBitrix(
        target: OverdueTarget,
        bitrix: KpiTasksBitrix,
    ): Promise<Map<string, number>> {
        const { domain, groupId, roster, dayEnd, now } = target;
        const end = dayEnd.toISOString();
        const counter = new KpiTasksCounter(bitrix);
        const base = {
            domain,
            departament: roster,
            groupId,
            deadlineTo: end,
            createdTo: end,
        };
        const counts = await counter.count(
            { ...base, openOnly: true },
            KPI_SHEET_OVERDUE_BATCH_CONTEXT,
        );
        // Снимок после конца дня (задержка, догоняющий): закрытые ПОСЛЕ конца
        // дня задачи на конец дня были открыты — прибавить (ревью schedule#3).
        if (now.getTime() >= dayEnd.getTime()) {
            const closedLater = await counter.count(
                { ...base, closedFrom: end },
                KPI_SHEET_OVERDUE_BATCH_CONTEXT,
            );
            for (const [userId, count] of closedLater) {
                counts.set(userId, (counts.get(userId) ?? 0) + count);
            }
        }
        return counts;
    }
}
