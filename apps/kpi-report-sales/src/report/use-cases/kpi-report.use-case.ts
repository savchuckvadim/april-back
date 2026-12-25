import { Logger } from '@nestjs/common';
import {
    IPBXList,
    IPortal,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import { PBXService } from '@/modules/pbx';
import { BitrixBaseApi } from '@/modules/bitrix';
import { BXUserDto, ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import { ReportData } from '../../shared/dto/kpi.dto';
import {
    assertBatchComplete,
    mergeBatchResults,
} from '../../shared/lib/batch-completeness.util';
import {
    normalizeReportPeriod,
    NormalizedReportPeriod,
} from '../../shared/lib/date-util';
import { ReportResultCacheService } from '../cache/report-result-cache.service';
import {
    writeKpiReportResult,
    type KpiReportResultTarget,
} from '../cache/kpi-report-result.writer';
import type { ReportResultSource } from '../cache/report-cache-ttl.util';
import { KPI_REPORT_BATCH_CONTEXT } from '../constants/report-queue.const';
import {
    addReportBatchCommands,
    reportBatchFields,
    reportCmdKey,
} from '../lib/report-batch-commands.util';
import {
    buildReportColumnsPlan,
    type ReportColumnsPlan,
} from '../lib/report-columns-plan.util';
import { buildReportRow } from '../lib/report-row.util';
import type { ReportTruncatedCells } from '../lib/report-truncation.util';
import {
    resolveReportViewOptions,
    type ReportViewOptions,
    type ResolvedReportViewOptions,
} from '../lib/report-view-options';
import {
    countOf,
    KpiReportExtrasLoader,
    type KpiReportExtrasBitrix,
    type KpiReportExtrasPortal,
} from './kpi-report-extras.loader';
import type { DayStoreGateWait } from '../../day-store/constants/day-store-gate.const';
import type { KpiDueCounts } from './kpi-due.calculator';
import { KpiTasksOverdueReads } from './kpi-tasks-overdue.reads';
import type { KpiTaskStoreSourcePort } from '../../task-store/source';
import {
    KpiReportFromStore,
    type KpiReportStorePort,
} from './kpi-report-from-store';
import { KpiReportPartials } from './kpi-report-partials';
import type { KpiReportPartialListener } from '../types/kpi-report-partial.type';

/** Что ещё считать (настройки вида отчёта портала, прочитаны вызывающим). */
export type ReportKpiOptions = ReportViewOptions;

/** Запрос расчёта: «Пересчитать» и режим хранилища из задачи воркера. */
export interface KpiReportRequest {
    forceRefresh?: boolean;
    /** Режим `on` (из задачи); не задан — читается из настройки портала. */
    dayStore?: boolean;
    /** Сколько ждать идущую дочитку; не задано — коротко (HTTP). */
    topUpWait?: DayStoreGateWait;
    /**
     * Клиент показывает промежуточные ответы (`progressive` задачи): сюда —
     * предварительные цифры после записи конверта `partial`. Не задан —
     * только итог, как раньше.
     */
    onPartial?: KpiReportPartialListener;
}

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
 * Режим хранилища `on` (store передан): числа — из хранилища, если ему
 * можно верить (`KpiReportFromStore`), иначе — как раньше; нет только
 * истории до периода — из Битрикса одно «К исполнению». Самопроверка
 * store не передаёт. «Просрочено (задачи)» — из хранилища задач по режиму
 * портала (`taskStore` передан, `KpiTasksOverdueReads`), иначе из Битрикса.
 * Отчёт по частям (`onPartial` запроса): предварительные цифры пути
 * хранилища — только через `KpiReportPartials` (конверт `partial`): числа
 * последней удачной дочитки, пока идёт свежая (1б), и первые цифры без
 * «Просрочено (задачи)», пока она читается из Битрикса; итог — как раньше.
 * НЕ Injectable: `new` + init(...) per-domain.
 */
export class ReportKpiUseCase {
    private readonly logger = new Logger(ReportKpiUseCase.name);
    protected portal: IPortal;
    protected portalKPIList?: IPBXList;
    protected portalHistoryList?: IPBXList;
    protected hook: string;
    private portalModel: PortalModel;
    private pbx: PBXService;
    private bitrixApi: BitrixBaseApi;
    private bitrix: KpiReportExtrasBitrix;
    private domain: string;
    private cache?: ReportResultCacheService;
    private store?: KpiReportStorePort;
    private taskStore?: KpiTaskStoreSourcePort;
    private view: ResolvedReportViewOptions = resolveReportViewOptions();
    /** Ячейки последнего расчёта, посчитанные по неполной выборке. */
    private truncated: ReportTruncatedCells = new Set<string>();
    /** Последний расчёт взят из хранилища показателей по дням. */
    private computedByStore = false;

    async init(
        domain: string,
        pbx: PBXService,
        cache?: ReportResultCacheService,
        options?: ReportKpiOptions,
        store?: KpiReportStorePort,
        taskStore?: KpiTaskStoreSourcePort,
    ) {
        const { portal, PortalModel, bitrix } = await pbx.init(domain);
        this.portalModel = PortalModel;
        this.pbx = pbx;

        if (!portal) throw new Error('Portal not found');

        this.bitrixApi = bitrix.api;
        this.bitrix = bitrix;
        this.portal = portal;
        this.domain = domain;
        this.cache = cache;
        this.store = store;
        this.taskStore = taskStore;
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
        request: KpiReportRequest = {},
    ): Promise<ReportData[]> {
        const departament = dto.departament;
        const period = normalizeReportPeriod(dto.dateFrom, dto.dateTo);
        this.truncated = new Set<string>();
        this.computedByStore = false;

        // Состав колонок общий со счётом из хранилища показателей по дням.
        const plan = buildReportColumnsPlan(
            this.portalKPIList?.bitrixfields,
            this.view,
        );
        const overdueReads = this.tasksOverdue(
            departament,
            period,
            plan,
            now,
            request.forceRefresh === true,
        );
        const overdue = overdueReads.flight();
        const {
            found,
            eventAction,
            eventActionType,
            actions,
            reported,
            dueColumns,
            columns,
        } = plan;
        const listKeys = reportBatchFields(
            String(this.portalKPIList?.bitrixId ?? ''),
            found,
        );
        const extras = this.extrasLoader(this.bitrix);
        // «К исполнению» из Битрикса — один счёт на оба пути (путь хранилища
        // зовёт его, когда истории до периода нет).
        const due = (): Promise<KpiDueCounts> =>
            extras.due(
                departament,
                period,
                dueColumns,
                found,
                listKeys,
                {
                    actions: eventAction.items ?? [],
                    types: eventActionType.items ?? [],
                },
                this.truncated,
            );
        // Режим хранилища — из задачи (воркер), иначе — из настройки портала.
        const dayStore =
            request.dayStore ?? (await this.store?.isOn(this.domain)) ?? false;
        const stored =
            dayStore && this.store
                ? await new KpiReportFromStore(this.store).build({
                      domain: this.domain,
                      departament,
                      period,
                      plan,
                      now,
                      forceRefresh: request.forceRefresh === true,
                      topUpWait: request.topUpWait,
                      tasksOverdue: () => overdue.start(),
                      tasksOverdueFromStore: () => overdueReads.fromStore(),
                      due,
                      // Промежуточные ответы пути хранилища: тем же кэшем
                      // и в тот же ключ, что итог из хранилища.
                      partials: new KpiReportPartials(
                          this.cache,
                          this.targetOf(period, departament, {
                              dayStore,
                              fromStore: true,
                          }),
                          request.onPartial,
                          this.logger,
                      ),
                  })
                : null;
        if (stored) {
            this.computedByStore = true;
            await this.writeCache(period, departament, stored.report, {
                dayStore,
                fromStore: !stored.dueFromBitrix,
            });
            return stored.report;
        }

        // Легаси-запрос шлёт в фильтры исходные строки (байт-в-байт как
        // прод), канон — ISO; см. NormalizedReportPeriod.bitrixFrom.
        const expectedKeys = addReportBatchCommands(
            this.bitrixApi,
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

        const dueCounts = await due();
        const breakdownCounts = await extras.breakdowns(
            departament,
            period,
            columns,
            found,
            listKeys,
            { all: actions, reported },
            this.truncated,
        );
        const overdueCounts = await overdue.get();

        const report = departament.map(user =>
            buildReportRow(user, columns, {
                actionCount: action =>
                    Number(merged.totals[reportCmdKey(user.ID, action.code)]) ||
                    0,
                dueCount: innerCode => countOf(dueCounts, user.ID, innerCode),
                breakdownCount: innerCode =>
                    countOf(breakdownCounts, user.ID, innerCode),
                tasksOverdueCount: () =>
                    overdueCounts.get(String(user.ID)) ?? 0,
            }),
        );
        await this.writeCache(period, departament, report, {
            dayStore,
            fromStore: false,
        });
        return report;
    }

    /**
     * Ячейки «сотрудник × колонка» последнего расчёта, посчитанные по
     * неполной выборке (`<userId>:<innerCode>`) — сверка хранилища их не
     * сравнивает. Отчёт от них не меняется.
     */
    truncatedCells(): string[] {
        return [...this.truncated];
    }

    /** Последний расчёт взят из хранилища (режим `on`, дни готовы). */
    computedFromStore(): boolean {
        return this.computedByStore;
    }

    /**
     * «Просрочено (задачи)» расчёта (`KpiTasksOverdueReads`): хранилище
     * задач (режим портала), иначе Битрикс. Параллельно с путём хранилища —
     * СВОИМ экземпляром: путь Битрикса может начаться, пока чтение идёт, и
     * пачки батча одного экземпляра смешались бы (колонки нет — без init).
     * Путь Битрикса — как на проде: основной экземпляр, после батча.
     * Закрытый период — из своего кэша (`KpiTasksOverdueCache`). Чтение —
     * `flight()`; придёт ли колонка из базы задач — `fromStore()`.
     */
    private tasksOverdue(
        departament: readonly BXUserDto[],
        period: NormalizedReportPeriod,
        plan: ReportColumnsPlan,
        now: Date,
        force: boolean,
    ): KpiTasksOverdueReads {
        return new KpiTasksOverdueReads({
            departament,
            period,
            columns: plan.columns,
            now,
            force,
            portal: this.extrasPortal(),
            cache: this.cache,
            taskStore: this.taskStore,
            bitrix: {
                own: async () => (await this.pbx.init(this.domain)).bitrix,
                main: this.bitrix,
            },
            loaderOf: bitrix => this.extrasLoader(bitrix),
            truncated: this.truncated,
            logger: this.logger,
        });
    }

    private extrasLoader(bitrix: KpiReportExtrasBitrix): KpiReportExtrasLoader {
        return new KpiReportExtrasLoader(
            bitrix,
            this.extrasPortal(),
            this.logger,
        );
    }

    private extrasPortal(): KpiReportExtrasPortal {
        return {
            domain: this.domain,
            timezone: () => this.portalModel.getTimezone(),
            // Группа обзвона портала (PortalDB) — только заданная явно:
            // запасная 41 из getSalesTaskGroupId — чужая группа.
            taskGroupId: () => this.portalModel.getConfiguredSalesTaskGroupId(),
        };
    }

    /** Куда пишется результат расчёта (итог и промежуточные). */
    private targetOf(
        period: NormalizedReportPeriod,
        departament: BXUserDto[],
        source: ReportResultSource,
    ): KpiReportResultTarget {
        const { domain, view } = this;
        return { domain, view, period, departament, source };
    }

    /** Write-through конверта результата (воркер, легаси-sync, снапшот). */
    private async writeCache(
        period: NormalizedReportPeriod,
        departament: BXUserDto[],
        report: ReportData[],
        source: ReportResultSource,
    ): Promise<void> {
        if (!this.cache) return;
        await writeKpiReportResult(
            this.cache,
            this.targetOf(period, departament, source),
            report,
        );
    }
}
