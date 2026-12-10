import { Logger } from '@nestjs/common';
import {
    IField,
    IPBXList,
    IPortal,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import { PBXService } from '@/modules/pbx';
import { BitrixBaseApi } from '@/modules/bitrix';
import { BXUserDto, ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import { Filter, ReportData } from '../../shared/dto/kpi.dto';
import {
    assertBatchComplete,
    mergeBatchResults,
} from '../../shared/lib/batch-completeness.util';
import {
    LISTS_ELEMENT_GET_METHOD,
    LISTS_IBLOCK_TYPE_ID,
} from '../../shared/constants/lists.const';
import {
    normalizeReportPeriod,
    NormalizedReportPeriod,
} from '../../shared/lib/date-util';
import { ReportResultCacheService } from '../cache/report-result-cache.service';
import {
    buildKpiReportResultKey,
    buildReportUsersKey,
} from '../cache/report-cache-key.util';
import { reportResultTtlSeconds } from '../cache/report-cache-ttl.util';
import {
    KPI_REPORT_BATCH_CONTEXT,
    KPI_REPORT_CACHE_APP,
} from '../constants/report-queue.const';
import {
    buildReportActions,
    findKpiListReportFields,
    reportedActions,
    type KpiListReportFields,
} from '../lib/report-actions.util';
import { reportDueColumns } from '../lib/report-due.util';
import { withExtraColumns } from '../lib/report-extra-columns.util';
import {
    reportActionFilter,
    type ReportBatchFields,
} from '../lib/report-main-filter.util';
import { buildReportRow, reportRowColumns } from '../lib/report-row.util';
import {
    resolveReportViewOptions,
    type ReportViewOptions,
    type ResolvedReportViewOptions,
} from '../lib/report-view-options';
import {
    countOf,
    KpiReportExtrasLoader,
    type KpiReportExtrasBitrix,
} from './kpi-report-extras.loader';

/** Ключ команды основного батча: сотрудник × действие. */
const reportCmdKey = (userId: string | number, code: string): string =>
    `user_${userId}_action_${code}`;

/** Что ещё считать (настройки вида отчёта портала, прочитаны вызывающим). */
export type ReportKpiOptions = ReportViewOptions;

/**
 * KPI-отчёт отдела продаж: батч lists.element.get (сотрудник × действие),
 * счётчики из result_total; сверх него — только по настройкам портала и
 * каждый своим батчем после основного (`KpiReportExtrasLoader`):
 * «К исполнению», подколонки признаков и типа клиента (выборка записей
 * колонок-источников), «Просрочено (задачи)» (задачи группы обзвона).
 *
 * Громкие ошибки: strict-батч + assertBatchComplete — пропавшая команда
 * (дроп rate-limiter) роняет расчёт, а не тихо занижает показатели.
 * Кардинальность фиксирована: у каждого сотрудника KPI по каждой колонке
 * строки (count 0 при нуле) — состав колонок общий с каталогом показателей
 * (`reportRowColumns` + `withExtraColumns`).
 *
 * Даты нормализуются к ISO (легаси DD.MM.YYYY и канон YYYY-MM-DD дают
 * одинаковые фильтры и один ключ кэша).
 *
 * НЕ Injectable: `new ReportKpiUseCase()` + init(domain, pbx, cache?, options?)
 * per-domain (правило CLAUDE.md). cache — write-through конверта результата.
 */
export class ReportKpiUseCase {
    private readonly logger = new Logger(ReportKpiUseCase.name);
    protected portal: IPortal;
    protected portalKPIList?: IPBXList;
    protected portalHistoryList?: IPBXList;
    protected hook: string;
    private portalModel: PortalModel;
    private bitrixApi: BitrixBaseApi;
    private bitrix: KpiReportExtrasBitrix;
    private domain: string;
    private cache?: ReportResultCacheService;
    private view: ResolvedReportViewOptions = resolveReportViewOptions();

    async init(
        domain: string,
        pbx: PBXService,
        cache?: ReportResultCacheService,
        options?: ReportKpiOptions,
    ) {
        const { portal, PortalModel, bitrix } = await pbx.init(domain);
        this.portalModel = PortalModel;

        if (!portal) throw new Error('Portal not found');

        this.bitrixApi = bitrix.api;
        this.bitrix = bitrix;
        this.portal = portal;
        this.domain = domain;
        this.cache = cache;
        this.view = resolveReportViewOptions(options);
        this.hook = this.portalModel.getHook();

        this.portalKPIList = this.portalModel.getListByCode(
            SALES_LIST_CODES.kpi,
        );
        this.portalHistoryList = this.portalModel.getListByCode(
            SALES_LIST_CODES.history,
        );
    }

    async generateKpiReport(
        dto: ReportGetFiltersDto,
        now: Date = new Date(),
    ): Promise<ReportData[]> {
        const departament = dto.departament;
        const period = normalizeReportPeriod(dto.dateFrom, dto.dateTo);

        const found = findKpiListReportFields(this.portalKPIList?.bitrixfields);
        // Отсутствующее поле приходит пустым, как и раньше: на портале без
        // полей действия и типа отчёт падает при сборке действий.
        const eventAction = found.eventAction as IField;
        const eventActionType = found.eventActionType as IField;
        const actions = buildReportActions(
            eventAction.items,
            eventActionType.items,
            this.view,
        );
        const reported = reportedActions(actions);
        const listKeys = this.batchFields(found);

        // Легаси-запрос шлёт в фильтры исходные строки (байт-в-байт как
        // прод), канон — ISO; см. NormalizedReportPeriod.bitrixFrom.
        const expectedKeys = this.generateBatchCommands(
            departament,
            actions,
            reported,
            listKeys,
            period,
        );
        const merged = mergeBatchResults(
            await this.bitrixApi.callBatchWithConcurrency(1, { strict: true }),
        );
        assertBatchComplete(merged, expectedKeys, KPI_REPORT_BATCH_CONTEXT);

        // Выключено на портале — ни колонок, ни запросов (решение владельца).
        const dueColumns = this.view.dueEnabled
            ? reportDueColumns(reported, found.due)
            : [];
        const columns = withExtraColumns(
            reportRowColumns(reported, dueColumns),
            {
                breakdowns: this.view,
                fields: found.breakdown,
                tasksOverdue: this.view.tasksOverdueEnabled,
            },
        );
        const extras = this.extrasLoader();
        const dueCounts = await extras.due(
            departament,
            period,
            dueColumns,
            found,
            listKeys,
            {
                actions: eventAction.items ?? [],
                types: eventActionType.items ?? [],
            },
        );
        const breakdownCounts = await extras.breakdowns(
            departament,
            period,
            columns,
            found,
            listKeys,
            { all: actions, reported },
        );
        const overdue = await extras.tasksOverdue(
            departament,
            period,
            columns,
            now,
        );

        const report = departament.map(user =>
            buildReportRow(user, columns, {
                actionCount: action =>
                    Number(merged.totals[reportCmdKey(user.ID, action.code)]) ||
                    0,
                dueCount: innerCode => countOf(dueCounts, user.ID, innerCode),
                breakdownCount: innerCode =>
                    countOf(breakdownCounts, user.ID, innerCode),
                tasksOverdueCount: () => overdue.get(String(user.ID)) ?? 0,
            }),
        );
        await this.writeCache(period, departament, report);
        return report;
    }

    private extrasLoader(): KpiReportExtrasLoader {
        return new KpiReportExtrasLoader(
            this.bitrix,
            {
                domain: this.domain,
                timezone: () => this.portalModel.getTimezone(),
                // Группа обзвона портала (PortalDB) — только заданная
                // явно: запасная 41 из getSalesTaskGroupId — чужая группа.
                taskGroupId: () =>
                    this.portalModel.getConfiguredSalesTaskGroupId(),
            },
            this.logger,
        );
    }

    /** Write-through конверта результата (воркер, легаси-sync, снапшот). */
    private async writeCache(
        period: NormalizedReportPeriod,
        departament: BXUserDto[],
        report: ReportData[],
    ): Promise<void> {
        if (!this.cache) return;
        const usersKey = buildReportUsersKey(departament.map(user => user.ID));
        await this.cache.setReady(
            KPI_REPORT_CACHE_APP,
            this.domain,
            buildKpiReportResultKey(
                period.fromIso,
                period.toIsoInclusive,
                usersKey,
                this.view,
            ),
            report,
            // Закрытый период — долгий кэш (решение 2026-11-25), открытый —
            // транспортный буфер доставки очереди, не кэш (2026-07-30).
            reportResultTtlSeconds(period.toIsoInclusive, new Date()),
        );
    }

    private batchFields(found: KpiListReportFields): ReportBatchFields {
        return {
            listId: String(this.portalKPIList?.bitrixId ?? ''),
            actionId: found.actionId as string,
            actionTypeId: found.actionTypeId as string,
            eventResponsibleId: found.eventResponsibleId as string,
            dateFieldForHookFrom: found.dateFieldForHookFrom as string,
            dateFieldForHookTo: found.dateFieldForHookTo as string,
        };
    }

    /**
     * Генерирует батч-команды и возвращает СПИСОК ОЖИДАЕМЫХ cmdKey —
     * единственный источник истины для контроля полноты результата и
     * фиксированной кардинальности отчёта. Команда — на каждое запрошенное
     * действие (`reportedActions`): группа «Звонок» одной командой со всеми
     * её типами, остальные (и отдельные колонки звонка по решению) — своим
     * типом.
     */
    private generateBatchCommands(
        departament: BXUserDto[],
        actions: readonly Filter[],
        reported: readonly Filter[],
        fields: ReportBatchFields,
        period: NormalizedReportPeriod,
    ): string[] {
        const expectedKeys: string[] = [];
        for (const user of departament) {
            for (const action of reported) {
                const cmdKey = reportCmdKey(user.ID, action.code);
                this.bitrixApi.addCmdBatch(cmdKey, LISTS_ELEMENT_GET_METHOD, {
                    IBLOCK_TYPE_ID: LISTS_IBLOCK_TYPE_ID,
                    IBLOCK_ID: fields.listId,
                    filter: reportActionFilter(
                        user,
                        action,
                        actions,
                        fields,
                        period,
                    ),
                    select: ['ID'],
                });
                expectedKeys.push(cmdKey);
            }
        }
        return expectedKeys;
    }
}
