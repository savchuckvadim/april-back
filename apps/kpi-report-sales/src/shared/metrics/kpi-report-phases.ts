import { observeReportPhase } from './kpi-metrics';
import {
    KPI_REPORT_PHASE,
    KPI_SOURCE,
    type KpiReportPhase,
    type KpiSource,
} from './kpi-metrics.const';
import { combineKpiSources, kpiSourceOf } from './kpi-source.util';

/** Этап расчёта отчёта закончен: какой, откуда числа, сколько мс. */
export type KpiReportPhaseListener = (
    phase: KpiReportPhase,
    source: KpiSource,
    ms: number,
) => void;

/** Выполнить этап и сообщить его время; упавший этап не сообщается. */
export async function timedKpiPhase<T>(
    listener: KpiReportPhaseListener | undefined,
    phase: KpiReportPhase,
    work: () => Promise<T>,
    sourceOf: (result: T) => KpiSource = () => KPI_SOURCE.bitrix,
): Promise<T> {
    const startedAt = Date.now();
    const result = await work();
    listener?.(phase, sourceOf(result), Date.now() - startedAt);
    return result;
}

/** Этапы одного отчёта: метрики и общий источник его чисел. */
export class KpiReportPhases {
    private overdue: KpiSource | null = null;

    readonly listener: KpiReportPhaseListener = (phase, source, ms) => {
        if (phase === KPI_REPORT_PHASE.tasksOverdue) this.overdue = source;
        observeReportPhase(phase, source, ms);
    };

    /** Показатели — из хранилища или Битрикса, задачи — своим путём. */
    source(fromStore: boolean): KpiSource {
        return combineKpiSources([kpiSourceOf(fromStore), this.overdue]);
    }
}
