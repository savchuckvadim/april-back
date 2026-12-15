import type { ReportData } from '../../shared/dto/kpi.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import { KPI_REPORT_CACHE_APP } from '../constants/report-queue.const';
import type { BXUserDto } from '../dto/kpi-report-request.dto';
import type { ResolvedReportViewOptions } from '../lib/report-view-options';
import {
    buildKpiReportResultKey,
    buildReportUsersKey,
} from './report-cache-key.util';
import {
    reportResultTtlFor,
    type ReportResultSource,
} from './report-cache-ttl.util';
import type { ReportResultCacheService } from './report-result-cache.service';

/** Куда и что писать: портал, вид отчёта, период, отдел, источник чисел. */
export interface KpiReportResultTarget {
    domain: string;
    view: ResolvedReportViewOptions;
    period: NormalizedReportPeriod;
    departament: readonly BXUserDto[];
    source: ReportResultSource;
}

/**
 * Write-through конверта KPI-отчёта (воркер, легаси-sync, снапшот) — в тот
 * же ключ, что опрашивает контроллер. Закрытый период — долгий кэш
 * (решение 2026-11-25), открытый и из хранилища — транспортный буфер
 * доставки очереди.
 */
export async function writeKpiReportResult(
    cache: ReportResultCacheService,
    target: KpiReportResultTarget,
    report: ReportData[],
): Promise<void> {
    const { period, source } = target;
    const usersKey = buildReportUsersKey(
        target.departament.map(user => user.ID),
    );
    await cache.setReady(
        KPI_REPORT_CACHE_APP,
        target.domain,
        buildKpiReportResultKey(
            period.fromIso,
            period.toIsoInclusive,
            usersKey,
            target.view,
            source.dayStore,
        ),
        report,
        reportResultTtlFor(period.toIsoInclusive, new Date(), source),
    );
}
