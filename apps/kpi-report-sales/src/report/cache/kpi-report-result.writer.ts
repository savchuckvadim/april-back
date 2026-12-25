import type { ReportData } from '../../shared/dto/kpi.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import { KPI_REPORT_PARTIAL_TTL_SECONDS } from '../constants/report-progressive.const';
import { KPI_REPORT_CACHE_APP } from '../constants/report-queue.const';
import type { BXUserDto } from '../dto/kpi-report-request.dto';
import type { ResolvedReportViewOptions } from '../lib/report-view-options';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';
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

/** Ключ конверта — тот же, что опрашивает контроллер. */
const resultKeyOf = (target: KpiReportResultTarget): string =>
    buildKpiReportResultKey(
        target.period.fromIso,
        target.period.toIsoInclusive,
        buildReportUsersKey(target.departament.map(user => user.ID)),
        target.view,
        target.source.dayStore,
    );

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
    await cache.setReady(
        KPI_REPORT_CACHE_APP,
        target.domain,
        resultKeyOf(target),
        report,
        reportResultTtlFor(period.toIsoInclusive, new Date(), source),
    );
}

/**
 * Промежуточный конверт KPI-отчёта (`partial`, короткий TTL) в тот же ключ:
 * итог (`writeKpiReportResult`) ляжет поверх. Промежуточное НИКОГДА не
 * пишется как ready — второй зритель или опрос получил бы его за итог.
 * `generatedAt` — время записи: то же уходит в WS `kpi-report:partial`.
 */
export async function writeKpiReportPartial(
    cache: ReportResultCacheService,
    target: KpiReportResultTarget,
    partial: KpiReportPartialResult,
    generatedAt: Date,
): Promise<void> {
    await cache.setPartial(
        KPI_REPORT_CACHE_APP,
        target.domain,
        resultKeyOf(target),
        partial,
        KPI_REPORT_PARTIAL_TTL_SECONDS,
        generatedAt,
    );
}
