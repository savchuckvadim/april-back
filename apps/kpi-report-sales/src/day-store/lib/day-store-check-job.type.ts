import type {
    KPI_DAY_STORE_JOB_KIND,
    KpiDayStoreNightlyJob,
    KpiDayStoreRangeJob,
} from '@lib/kpi-day-store';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { ReportViewOptions } from '../../report/lib/report-view-options';
import type { DayStoreReportCounts } from './day-store-report-counts.util';

/**
 * Джоба сверки: готовый результат старого отчёта (компактные счётчики),
 * неполные ячейки и то, как отчёт считался (состав колонок). Ставит воркер
 * KPI-отчёта (или ночная самопроверка считает сразу), выполняет воркер
 * очереди хранилища.
 */
export interface DayStoreCheckJob {
    kind: typeof KPI_DAY_STORE_JOB_KIND.check;
    domain: string;
    /** Период отчёта YYYY-MM-DD включительно. */
    from: string;
    to: string;
    departament: BXUserDto[];
    view: ReportViewOptions;
    baseline: DayStoreReportCounts;
    /** Ключи `<userId>:<innerCode>` неполных ячеек старого отчёта. */
    truncated: string[];
}

/** Любая задача очереди хранилища. */
export type DayStoreQueueJob =
    | KpiDayStoreRangeJob
    | KpiDayStoreNightlyJob
    | DayStoreCheckJob;
