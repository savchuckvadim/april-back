/**
 * Колонки листа Google — как вкладка «Сводный» отчёта (чистые функции):
 * шесть бакетов звонков (`CALLING_TYPES`), «Эфир, мин», колонки событий
 * отчёта без сводных и звонковых действий (`KPI_SHEET_MERGED_EXCLUDED_CODES`,
 * подколонки входят; «Просрочено (задачи)» в хранилище не считается —
 * вместо неё «Просрочено на конец дня» в конце), колонка плана вплотную
 * перед своим фактом. Код колонки — ключ своего названия портала
 * (`ev:`, `call:`, `plan:`), подпись — своё название или исходное; план
 * без своего названия — «План: <подпись факта>».
 */
import {
    REPORT_VIEW_LABEL_PREFIXES,
    reportViewLabelKey,
    type ReportViewLabels,
} from '@lib/portal-lib/store/app-settings';
import { PLAN_FACT_SOURCE } from '../../plans/constants/plan-indicators.const';
import type { EnabledPlanIndicator } from '../../plans/domain/enabled-plan-indicators.util';
import type { ReportRowColumn } from '../../report/lib/report-row.util';
import { CALLING_TYPES } from '../../report/types/calling-statistic.type';
import {
    KPI_SHEET_EXTRA_COLUMN,
    KPI_SHEET_MERGED_EXCLUDED_CODES,
    KPI_SHEET_PLAN_LABEL_PREFIX,
} from '../constants/kpi-sheet-app.const';
import type { KpiSheetColumnSpec } from '../types/kpi-sheet-app.type';

const EXCLUDED: ReadonlySet<string> = new Set(KPI_SHEET_MERGED_EXCLUDED_CODES);

/** Что нужно колонкам: колонки отчёта, свои названия, показатели планов. */
export interface KpiSheetColumnsInput {
    reportColumns: readonly ReportRowColumn[];
    labels: ReportViewLabels;
    /** Включённые и видимые показатели планов (пусто — планов нет). */
    planIndicators: readonly EnabledPlanIndicator[];
}

const labelOf = (
    labels: ReportViewLabels,
    code: string,
    fallback: string,
): string => labels[code]?.trim() || fallback;

/** Бакеты звонков: `call:<id>`. */
function callColumns(labels: ReportViewLabels): KpiSheetColumnSpec[] {
    return CALLING_TYPES.map(type => {
        const code = reportViewLabelKey(
            REPORT_VIEW_LABEL_PREFIXES.calling,
            type.id,
        );
        return {
            code,
            title: labelOf(labels, code, type.action),
            source: { kind: 'call', bucket: type.id },
        };
    });
}

/** Колонки событий «Сводного»: по innerCode без повторов. */
function eventColumns(
    reportColumns: readonly ReportRowColumn[],
    labels: ReportViewLabels,
): KpiSheetColumnSpec[] {
    const seen = new Set<string>();
    return reportColumns.flatMap(column => {
        if (
            column.kind === 'tasks' ||
            EXCLUDED.has(column.innerCode) ||
            seen.has(column.innerCode)
        ) {
            return [];
        }
        seen.add(column.innerCode);
        const code = reportViewLabelKey(
            REPORT_VIEW_LABEL_PREFIXES.event,
            column.innerCode,
        );
        return [
            {
                code,
                title: labelOf(labels, code, column.name.trim()),
                source: {
                    kind: 'event' as const,
                    innerCode: column.innerCode,
                    due: column.kind === 'due',
                },
            },
        ];
    });
}

/** Код колонки факта планового показателя; финансов на листе нет — null. */
function factCodeOf(indicator: EnabledPlanIndicator): string | null {
    switch (indicator.factSource) {
        case PLAN_FACT_SOURCE.kpi:
            return reportViewLabelKey(
                REPORT_VIEW_LABEL_PREFIXES.event,
                indicator.factKey,
            );
        case PLAN_FACT_SOURCE.calling:
            return reportViewLabelKey(
                REPORT_VIEW_LABEL_PREFIXES.calling,
                indicator.factKey,
            );
        case PLAN_FACT_SOURCE.airtime:
            return KPI_SHEET_EXTRA_COLUMN.airtime.code;
        default:
            return null;
    }
}

/** Вставить колонки планов вплотную перед фактом; нет факта — нет плана. */
function withPlanColumns(
    columns: readonly KpiSheetColumnSpec[],
    indicators: readonly EnabledPlanIndicator[],
    labels: ReportViewLabels,
): KpiSheetColumnSpec[] {
    const byFact = new Map<string, EnabledPlanIndicator[]>();
    for (const indicator of indicators) {
        const fact = factCodeOf(indicator);
        if (fact) byFact.set(fact, [...(byFact.get(fact) ?? []), indicator]);
    }
    return columns.flatMap(column => {
        const plans = (byFact.get(column.code) ?? []).map(indicator => {
            const code = reportViewLabelKey(
                REPORT_VIEW_LABEL_PREFIXES.plan,
                indicator.code,
            );
            return {
                code,
                title: labelOf(
                    labels,
                    code,
                    `${KPI_SHEET_PLAN_LABEL_PREFIX}${column.title}`,
                ),
                source: { kind: 'plan' as const, planCode: indicator.code },
            };
        });
        return [...plans, column];
    });
}

/** Колонки листа (без постоянных «ключ», «Дата», «Менеджер»). */
export function kpiSheetColumns(
    input: KpiSheetColumnsInput,
): KpiSheetColumnSpec[] {
    const base: KpiSheetColumnSpec[] = [
        ...callColumns(input.labels),
        { ...KPI_SHEET_EXTRA_COLUMN.airtime, source: { kind: 'air' } },
        ...eventColumns(input.reportColumns, input.labels),
        { ...KPI_SHEET_EXTRA_COLUMN.overdueEod, source: { kind: 'eod' } },
    ];
    return withPlanColumns(base, input.planIndicators, input.labels);
}
