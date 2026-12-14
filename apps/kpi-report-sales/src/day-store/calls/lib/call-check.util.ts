/**
 * Сверка статистики звонков: старый счёт (`CallingStatisticUseCase`,
 * result_total voximplant) против сумм часов хранилища — по парам
 * «сотрудник × бакет». Сотрудники — только id (имён в журнале нет).
 * Чистые функции.
 */
import type { KpiCallCounts } from '@lib/kpi-day-store';
import { DAY_STORE_CHECK_SAMPLE_SIZE } from '../../constants/day-store.const';
import type { ICallingStatisticResult } from '../../../report/types/calling-statistic.type';
import { CALL_BUCKET_FIELDS } from './call-hour-rollup.util';

export interface DayStoreCallsComparison {
    matched: number;
    /** Из совпавших — ненулевых. */
    matchedNonZero: number;
    mismatched: number;
    /** Первые расхождения: «сотрудник <id> <бакет>: Битрикс → хранилище». */
    sample: string[];
}

export function compareCallingCounts(
    legacy: readonly ICallingStatisticResult[],
    stored: ReadonlyMap<number, KpiCallCounts>,
    sampleSize: number = DAY_STORE_CHECK_SAMPLE_SIZE,
): DayStoreCallsComparison {
    const result: DayStoreCallsComparison = {
        matched: 0,
        matchedNonZero: 0,
        mismatched: 0,
        sample: [],
    };
    for (const row of legacy) {
        const userId = Number(row.user.ID);
        const counts = stored.get(userId);
        for (const calling of row.callings) {
            const storedCount = counts?.[CALL_BUCKET_FIELDS[calling.id]] ?? 0;
            if (storedCount === calling.count) {
                result.matched += 1;
                if (calling.count !== 0) result.matchedNonZero += 1;
                continue;
            }
            result.mismatched += 1;
            if (result.sample.length < sampleSize) {
                result.sample.push(
                    `сотрудник ${userId} ${calling.id}: ${calling.count} → ${storedCount}`,
                );
            }
        }
    }
    return result;
}

/** Строка журнала сверки звонков за период. */
export function formatCallsCheckLine(
    head: string,
    comparison: DayStoreCallsComparison,
): string {
    const line =
        `${head} звонки: совпало ${comparison.matched} (из них ненулевых ` +
        `${comparison.matchedNonZero}), расхождений ${comparison.mismatched}`;
    return comparison.sample.length
        ? `${line}, первые ${comparison.sample.length}: ${comparison.sample.join('; ')}`
        : line;
}
