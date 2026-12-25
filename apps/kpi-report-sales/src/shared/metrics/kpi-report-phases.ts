import { observeReportPhase } from './kpi-metrics';
import {
    KPI_REPORT_PHASE,
    KPI_SOURCE,
    type KpiReportPhase,
    type KpiSource,
} from './kpi-metrics.const';
import { combineKpiSources } from './kpi-source.util';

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
    /** Числа пути хранилища: «К исполнению» могло прийти из Битрикса. */
    private stored: KpiSource = KPI_SOURCE.store;

    readonly listener: KpiReportPhaseListener = (phase, source, ms) => {
        if (phase === KPI_REPORT_PHASE.tasksOverdue) this.overdue = source;
        if (phase === KPI_REPORT_PHASE.store) this.stored = source;
        observeReportPhase(phase, source, ms);
    };

    /** Показатели — из хранилища или Битрикса, задачи — своим путём. */
    source(fromStore: boolean): KpiSource {
        const numbers = fromStore ? this.stored : KPI_SOURCE.bitrix;
        return combineKpiSources([numbers, this.overdue]);
    }
}
