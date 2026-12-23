/**
 * Ответ контроллера по конверту из кэша (чистая функция).
 *
 * ready — данные + дата расчёта (generatedAt из конверта) + признак
 * закрытого периода (closedPeriod): фронт показывает «Рассчитано …» и
 * кнопку «Пересчитать» (forceRefresh). error — текст ошибки без
 * авто-редиспатча. Промах кэша (null) — ответа нет, контроллер ставит job.
 * partial — не итог: `toCachedReportResponse` его не отдаёт (задача
 * ставится, старый фронт ждёт), а клиенту с `progressive` KPI-отчёт отдаёт
 * его `toPartialReportResponse`.
 */
import type { ReportData } from '../../shared/dto/kpi.dto';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    KPI_REPORT_PARTIAL_STATUS,
    type KpiReportPendingColumn,
} from '../constants/report-progressive.const';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';
import type { ReportResultEnvelope } from './report-result-cache.service';
import { isClosedReportPeriod } from './report-cache-ttl.util';

export type CachedReportResponse<T> =
    | {
          status: 'ready';
          data: T;
          requestKey: string;
          generatedAt: string;
          closedPeriod: boolean;
      }
    | { status: 'error'; message: string; requestKey: string };

export const toCachedReportResponse = <T>(
    envelope: ReportResultEnvelope<T, unknown> | null,
    requestKey: string,
    toIsoInclusive: IsoDate,
    now: Date,
): CachedReportResponse<T> | null => {
    if (envelope?.status === 'ready') {
        return {
            status: 'ready',
            data: envelope.data,
            requestKey,
            generatedAt: envelope.generatedAt,
            closedPeriod: isClosedReportPeriod(toIsoInclusive, now),
        };
    }
    if (envelope?.status === 'error') {
        return { status: 'error', message: envelope.message, requestKey };
    }
    return null;
};

/** Промежуточный ответ KPI-отчёта из конверта `partial` (с `progressive`). */
export interface PartialReportResponse {
    status: typeof KPI_REPORT_PARTIAL_STATUS;
    data: ReportData[];
    requestKey: string;
    generatedAt: string;
    closedPeriod: boolean;
    dataAsOf: string | null;
    pending: KpiReportPendingColumn[];
}

export const toPartialReportResponse = (
    envelope: ReportResultEnvelope<unknown, KpiReportPartialResult> | null,
    requestKey: string,
    toIsoInclusive: IsoDate,
    now: Date,
): PartialReportResponse | null => {
    if (envelope?.status !== KPI_REPORT_PARTIAL_STATUS) return null;
    const { report, dataAsOf, pending } = envelope.data;
    return {
        status: KPI_REPORT_PARTIAL_STATUS,
        data: report,
        requestKey,
        generatedAt: envelope.generatedAt,
        closedPeriod: isClosedReportPeriod(toIsoInclusive, now),
        dataAsOf,
        pending,
    };
};
