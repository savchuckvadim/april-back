/**
 * Хранилище показателей по дням для дайджеста (`DayStoreReportSource`):
 * режим портала, часы телефонии дня — с теми же воротами готовности и
 * дочиткой, что у отчёта, — и «Пересчитать» (перечитка в очереди
 * хранилища).
 */
import type { KpiCallHourInput } from '@lib/kpi-day-store';
import type { DAY_STORE_REPORT_KIND } from '../../day-store/report-source/day-store-readiness.gate';
import type { DayStoreDayQuery } from '../../day-store/report-source/day-store-report.source';
import type { DayStoreRereadQuery } from '../../day-store/report-source/day-store-reread.scheduler';

export interface DigestDayStorePort {
    /** Режим портала `on` (сбой чтения режима — false). */
    isOn(domain: string): Promise<boolean>;
    /** Часы дня по всем сотрудникам; хранилищу нельзя верить — null. */
    callHoursOfDay(query: DayStoreDayQuery): Promise<KpiCallHourInput[] | null>;
    requestReread(
        query: DayStoreRereadQuery,
        kind: typeof DAY_STORE_REPORT_KIND.calls,
    ): Promise<void>;
}
