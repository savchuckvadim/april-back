/**
 * Сверка отчёта из Битрикса со счётом из хранилища — на компактных
 * счётчиках «сотрудник → колонка → число» (в джобу сверки уходят они, а не
 * весь ReportData). Колонка «Просрочено (задачи)» не сравнивается (её в
 * хранилище нет), неполные ячейки старого отчёта и «К исполнению» без
 * истории — пропускаются с причиной. Сотрудники — только по id: имён нет
 * ни в джобе, ни в итоге сверки (check_result). Чистые функции.
 */
import { createHash } from 'crypto';
import type { KpiDayCheckResult } from '@lib/kpi-day-store';
import type { ReportData } from '../../shared/dto/kpi.dto';
import { REPORT_TASKS_OVERDUE_COLUMN } from '../../report/lib/report-extra-columns.util';
import { reportCellKey } from '../../report/lib/report-truncation.util';
import {
    DAY_STORE_CHECK_LOG_TAG,
    DAY_STORE_CHECK_SAMPLE_SIZE,
} from '../constants/day-store.const';

/** Счётчики отчёта: userId → innerCode → число. */
export interface DayStoreReportCounts {
    users: Record<string, Record<string, number>>;
}

/** Что не сравнивать: неполные ячейки и колонки без достоверной истории. */
export interface DayStoreCompareSkip {
    /** Ключи `<userId>:<innerCode>` неполных ячеек старого отчёта. */
    cells: ReadonlySet<string>;
    /** Колонки, исключённые целиком («К исполнению» без истории). */
    columns: ReadonlySet<string>;
}

export interface DayStoreComparison {
    matched: number;
    /** Из совпавших — ненулевых. */
    matchedNonZero: number;
    mismatched: number;
    /** Пропущено: неполные ячейки и исключённые колонки. */
    skipped: { truncated: number; columns: number };
    /** Первые расхождения: «сотрудник <id> колонка: Битрикс → хранилище». */
    sample: string[];
}

/** Колонки, которые не сверяются никогда. */
const UNCHECKED_COLUMNS: ReadonlySet<string> = new Set([
    REPORT_TASKS_OVERDUE_COLUMN.innerCode,
]);

/** ReportData → компактные счётчики (повтор колонки — те же числа). */
export function toReportCounts(
    report: readonly ReportData[],
): DayStoreReportCounts {
    const counts: DayStoreReportCounts = { users: {} };
    for (const row of report) {
        counts.users[String(row.id)] = Object.fromEntries(
            row.kpi.map(kpi => [kpi.id, kpi.count]),
        );
    }
    return counts;
}

/** Отпечаток состава сотрудников (для jobId сверки). */
export function usersKeyOf(userIds: readonly (string | number)[]): string {
    const sorted = [...new Set(userIds.map(String))].sort().join(',');
    return createHash('sha1').update(sorted).digest('hex').slice(0, 12);
}

export function compareReportCounts(
    base: DayStoreReportCounts,
    stored: DayStoreReportCounts,
    skip: DayStoreCompareSkip,
    sampleSize: number = DAY_STORE_CHECK_SAMPLE_SIZE,
): DayStoreComparison {
    const result: DayStoreComparison = {
        matched: 0,
        matchedNonZero: 0,
        mismatched: 0,
        skipped: { truncated: 0, columns: 0 },
        sample: [],
    };
    for (const [userId, columns] of Object.entries(base.users)) {
        const storedColumns = stored.users[userId] ?? {};
        for (const [column, count] of Object.entries(columns)) {
            if (UNCHECKED_COLUMNS.has(column)) continue;
            if (skip.columns.has(column)) {
                result.skipped.columns += 1;
                continue;
            }
            if (skip.cells.has(reportCellKey(userId, column))) {
                result.skipped.truncated += 1;
                continue;
            }
            const storedCount = storedColumns[column] ?? 0;
            if (storedCount === count) {
                result.matched += 1;
                if (count !== 0) result.matchedNonZero += 1;
                continue;
            }
            result.mismatched += 1;
            if (result.sample.length < sampleSize) {
                result.sample.push(
                    `сотрудник ${userId} ${column}: ${count} → ${storedCount}`,
                );
            }
        }
    }
    return result;
}

/** Пояснения к пропускам для журнала и итога дня. */
export function skipNotes(
    comparison: DayStoreComparison,
    extra: readonly string[] = [],
): string[] {
    const notes = [...extra];
    if (comparison.skipped.truncated) {
        notes.push(
            `неполная выборка старого отчёта: ${comparison.skipped.truncated}`,
        );
    }
    return notes;
}

const skippedTotal = (comparison: DayStoreComparison): number =>
    comparison.skipped.truncated + comparison.skipped.columns;

/** Итог сверки для строки состояния дня. */
export function toCheckResult(
    comparison: DayStoreComparison,
    period: { from: string; to: string },
    notes: readonly string[],
    checkedAt: Date,
): KpiDayCheckResult {
    return {
        checkedAt: checkedAt.toISOString(),
        from: period.from,
        to: period.to,
        matched: comparison.matched,
        matchedNonZero: comparison.matchedNonZero,
        mismatched: comparison.mismatched,
        skipped: skippedTotal(comparison),
        notes: [...notes],
        sample: comparison.sample,
    };
}

/**
 * Строка журнала: `[day-store check] домен период: совпало N (из них
 * ненулевых K), расхождений M, пропущено S (причины), первые 10: …`.
 */
export function formatCheckLine(
    domain: string,
    period: { from: string; to: string },
    comparison: DayStoreComparison,
    notes: readonly string[],
): string {
    const skipped = skippedTotal(comparison);
    const head =
        `${DAY_STORE_CHECK_LOG_TAG} ${domain} ${period.from}…${period.to}: ` +
        `совпало ${comparison.matched} (из них ненулевых ` +
        `${comparison.matchedNonZero}), расхождений ${comparison.mismatched}, ` +
        `пропущено ${skipped}` +
        (notes.length ? ` (${notes.join('; ')})` : '');
    return comparison.sample.length
        ? `${head}, первые ${comparison.sample.length}: ${comparison.sample.join('; ')}`
        : head;
}
