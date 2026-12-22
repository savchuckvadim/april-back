/**
 * Дни записи и строка журнала (чистые функции). Дни — местные дни
 * портала; будущие отбрасываются; без явных дней (кнопка без периода) —
 * окно ночной записи: от «сегодня минус N» по вчера.
 */
import { enumerateIsoDays, shiftIsoDay } from '@lib/kpi-day-store';
import type { KpiSheetWriteJob, KpiSheetWriteSummary } from '@lib/kpi-sheet';
import type { ReportSheetSettings } from '@lib/portal-lib/store/app-settings';

/** Окно ночной записи: `backfillDays` дней по вчера включительно. */
export function kpiSheetNightlyRange(
    today: string,
    backfillDays: number,
): { from: string; to: string } {
    return {
        from: shiftIsoDay(today, -backfillDays),
        to: shiftIsoDay(today, -1),
    };
}

/** Дни джобы записи (не позже сегодняшнего). */
export function kpiSheetJobDays(
    job: Pick<KpiSheetWriteJob, 'from' | 'to'>,
    settings: Pick<ReportSheetSettings, 'backfillDays'>,
    today: string,
): string[] {
    const range =
        job.from && job.to
            ? { from: job.from, to: job.to }
            : kpiSheetNightlyRange(today, settings.backfillDays);
    const to = range.to > today ? today : range.to;
    return enumerateIsoDays(range.from, to);
}

/** Строка журнала записи. */
export function kpiSheetLogLine(
    domain: string,
    days: readonly string[],
    skipped: number,
    summary: KpiSheetWriteSummary | null,
): string {
    const period = days.length
        ? `${days[0]}…${days[days.length - 1]}`
        : 'нет дней';
    const head = `${domain}: дни ${period} (готово ${days.length - skipped}, пропущено ${skipped})`;
    if (!summary) return `${head}, на лист ничего не записано`;
    return (
        `${head}, строк ${summary.updated + summary.appended} ` +
        `(обновлено ${summary.updated}, дописано ${summary.appended}` +
        `${summary.removed ? `, убрано лишних ${summary.removed}` : ''}), ` +
        `новых колонок ${summary.columnsAdded}${summary.tabCreated ? ', лист создан' : ''}, ` +
        `${summary.ms} мс, запросов к Google ${summary.requests}, ` +
        `через прокси: ${summary.viaProxy ? 'да' : 'нет'}`
    );
}
