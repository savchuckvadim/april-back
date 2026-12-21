import { Injectable } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { BxDepartmentStructureService } from '@lib/bx-department';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import { KpiSheetSettingsReader } from '@lib/kpi-sheet';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import type { PlanIndicatorCode } from '../../plans/constants/plan-indicators.const';
import {
    enabledPlanIndicators,
    type EnabledPlanIndicator,
} from '../../plans/domain/enabled-plan-indicators.util';
import { isPlanIndicatorVisible } from '../../plans/domain/visible-plan-indicators.util';
import { PlansConfigService } from '../../plans/services/plans-config.service';
import { PortalViewReader } from '../../portal-view/portal-view.reader';
import {
    buildReportColumnsPlan,
    type ReportColumnsPlan,
} from '../../report/lib/report-columns-plan.util';
import type { ResolvedReportViewOptions } from '../../report/lib/report-view-options';
import { ReportViewSettingsReader } from '../../report/services/report-view-settings.reader';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import { SalesRosterReader } from '../../shared/lib/sales-roster.reader';
import type { KpiSheetColumnSpec } from '../types/kpi-sheet-app.type';
import { kpiSheetColumns } from './kpi-sheet-columns.util';

/** Всё о портале, что нужно строкам листа: колонки, отчёт, ростер, флаги. */
export interface KpiSheetPortalContext {
    domain: string;
    portalId: bigint;
    /** Хранилище показателей наполняется (режим не «Выключено»). */
    storeEnabled: boolean;
    plansByDay: boolean;
    /** Состав отчёта (колонки, действия) — тот же, что у отчёта портала. */
    plan: ReportColumnsPlan;
    columns: KpiSheetColumnSpec[];
    /** Коды планов, у которых на листе есть колонка. */
    planCodes: PlanIndicatorCode[];
    /** Сотрудники отделов продаж (без повторов). */
    roster: BXUserDto[];
}

/**
 * Контекст строк листа портала: вид отчёта и его колонки (по полям списка
 * «ОП KPI» из слепка портала — `pbx.init` только ради PortalModel, без
 * запросов к Битриксу), свои названия, включённые и видимые показатели
 * планов (только при планах по дням, без скрытых колонок), ростер отделов
 * продаж. Без bitrix-состояния в полях.
 */
@Injectable()
export class KpiSheetContextReader {
    constructor(
        private readonly pbx: PBXService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly sheetSettings: KpiSheetSettingsReader,
        private readonly viewSettings: ReportViewSettingsReader,
        private readonly portalView: PortalViewReader,
        private readonly plansConfig: PlansConfigService,
        private readonly structure: BxDepartmentStructureService,
    ) {}

    async read(domain: string): Promise<KpiSheetPortalContext> {
        const portalId = await this.portals.requirePortalId(domain);
        const dependencies = await this.sheetSettings.dependencies(domain);
        const { view } = await this.viewSettings.readForReport(domain);
        const { PortalModel } = await this.pbx.init(domain);
        const plan = buildReportColumnsPlan(
            PortalModel.getListByCode(SALES_LIST_CODES.kpi)?.bitrixfields,
            view,
        );
        const portalView = await this.portalView.read(domain);
        const planIndicators = dependencies.plansByDay
            ? await this.planIndicators(
                  domain,
                  view,
                  portalView.planColumnsHidden,
              )
            : [];
        const columns = kpiSheetColumns({
            reportColumns: plan.columns,
            labels: portalView.labels,
            planIndicators,
        });
        return {
            domain,
            portalId,
            storeEnabled: dependencies.storeEnabled,
            plansByDay: dependencies.plansByDay,
            plan,
            columns,
            planCodes: columns.flatMap(column =>
                column.source.kind === 'plan' ? [column.source.planCode] : [],
            ),
            roster: await new SalesRosterReader(this.structure).users(domain),
        };
    }

    /** Включённые показатели, видимые порталу, без скрытых колонок планов. */
    private async planIndicators(
        domain: string,
        view: ResolvedReportViewOptions,
        hidden: readonly string[],
    ): Promise<EnabledPlanIndicator[]> {
        const config = await this.plansConfig.getConfig(domain);
        const hiddenCodes = new Set(hidden);
        return enabledPlanIndicators(config.indicators).filter(
            indicator =>
                isPlanIndicatorVisible(indicator, view) &&
                !hiddenCodes.has(indicator.code),
        );
    }
}
