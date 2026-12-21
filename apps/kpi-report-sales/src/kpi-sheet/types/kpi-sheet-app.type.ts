/**
 * Колонки и данные дня для листа Google на стороне kpi-report-sales:
 * колонка знает, откуда её число (бакет звонков, эфир, колонка отчёта,
 * план, снимок просрочек); данные сотрудника за день — то, из чего
 * считаются ячейки.
 */
import type { KpiCallCounts } from '@lib/kpi-day-store';
import type { KpiSheetColumn } from '@lib/kpi-sheet';
import type { PlanIndicatorCode } from '../../plans/constants/plan-indicators.const';
import type { CallingDuration } from '../../report/types/calling-statistic.type';
import type { FilterInnerCode } from '../../shared/dto/kpi.dto';

/** Откуда число колонки. */
export type KpiSheetColumnSource =
    | { kind: 'call'; bucket: CallingDuration }
    | { kind: 'air' }
    | { kind: 'event'; innerCode: FilterInnerCode; due: boolean }
    | { kind: 'plan'; planCode: PlanIndicatorCode }
    | { kind: 'eod' };

/** Колонка листа с источником числа. */
export interface KpiSheetColumnSpec extends KpiSheetColumn {
    source: KpiSheetColumnSource;
}

/** Данные сотрудника за день, из которых считаются ячейки. */
export interface KpiSheetUserDay {
    /** Счётчики колонок отчёта по innerCode. */
    kpi: ReadonlyMap<string, number>;
    /** «К исполнению» можно считать: готовы 90 дней истории. */
    dueReady: boolean;
    /** Звонки дня; телефония дня не готова — null (ячейки пустые). */
    calls: KpiCallCounts | null;
    /** План дня по показателю; планы выключены или нет плана — нет ключа / null. */
    plans: ReadonlyMap<PlanIndicatorCode, number | null>;
    /** Снимок «Просрочено на конец дня»; не снимали — null (пусто, не 0). */
    overdueEod: number | null;
}
