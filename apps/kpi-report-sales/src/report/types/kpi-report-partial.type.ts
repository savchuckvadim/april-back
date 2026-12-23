import type { ReportData } from '../../shared/dto/kpi.dto';
import type { KpiReportPendingColumn } from '../constants/report-progressive.const';

/**
 * Промежуточный результат KPI-отчёта (контракт partial): строки уже есть,
 * но цифры предварительные. Лежит в конверте `partial` кэша результата и
 * уходит телом WS `kpi-report:partial`; итогом он не бывает никогда.
 */
export interface KpiReportPartialResult {
    /**
     * Строки отчёта. Ячейки колонок из `pending` не посчитаны — их число
     * показывать нельзя (на экране «…»).
     */
    report: ReportData[];
    /**
     * Цифры хранилища на момент последней удачной дочитки (ISO 8601, UTC);
     * null — цифры свежие, не хватает только колонок `pending`.
     */
    dataAsOf: string | null;
    /** Колонки (innerCode), которых ещё нет. */
    pending: KpiReportPendingColumn[];
}

/**
 * Куда отдать промежуточный результат после записи конверта (воркер — WS
 * всем сокетам, ждущим ключ).
 */
export type KpiReportPartialListener = (
    partial: KpiReportPartialResult,
) => Promise<void>;
