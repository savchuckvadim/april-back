/**
 * Часы телефонии из хранилища (kpi_call_facts: местный день × час ×
 * сотрудник) → партиция звонков дня дайджеста — та же, что строит
 * `reduceCallRows` из строк voximplant. Звонки дайджест берёт с фильтром
 * `>CALL_DURATION: 0` (как эфир), поэтому из часа хранилища идут колонки
 * эфира, а не «все наборы»:
 *  - звонков — `callsAnswered` (длиннее 0 с, любой тип), секунд —
 *    `secondsAll`; входящие — `callsIn`/`secondsIn`, исходящие —
 *    `callsOut`/`secondsOut`;
 *  - бакеты: «все» — `callsAnswered`, «> N с» — `callsN` (дольше N с —
 *    значит и дольше 0 с);
 *  - почасовые корзины — `callsAnswered`/`secondsAll` своего часа.
 * Часы без звонков длиннее 0 с (только наборы) отбрасываются: из Битрикса
 * таких строк не приходит, сотрудник без эфира в партицию не попадает.
 * Чистые функции.
 */
import type { KpiCallCounts, KpiCallHourInput } from '@lib/kpi-day-store';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    KPI_DIGEST_CALL_BUCKET_ALL,
    type KPI_DIGEST_CALL_DURATION_BUCKETS,
} from '../constants/digest.const';
import type { KpiDigestCallsDto } from '../dto/digest-response.dto';
import type { DigestCallsPartition } from '../types/digest-partition.type';
import { emptyCalls } from './digest-calls.util';

type DigestCallBucket =
    | typeof KPI_DIGEST_CALL_BUCKET_ALL
    | (typeof KPI_DIGEST_CALL_DURATION_BUCKETS)[number];

/** Бакет длительности дайджеста → колонка часа хранилища. */
export const DIGEST_CALL_BUCKET_STORE_FIELDS = {
    [KPI_DIGEST_CALL_BUCKET_ALL]: 'callsAnswered',
    30: 'calls30',
    60: 'calls60',
    180: 'calls180',
    300: 'calls300',
    600: 'calls600',
} as const satisfies Record<DigestCallBucket, keyof KpiCallCounts>;

/** Добавить час хранилища в ячейку сотрудника. */
export function addStoredCallHour(
    cell: KpiDigestCallsDto,
    row: KpiCallHourInput,
): void {
    cell.callsCount += row.callsAnswered;
    cell.airtimeSeconds += row.secondsAll;
    cell.incoming.count += row.callsIn;
    cell.incoming.seconds += row.secondsIn;
    cell.outgoing.count += row.callsOut;
    cell.outgoing.seconds += row.secondsOut;
    for (const [bucket, field] of Object.entries(
        DIGEST_CALL_BUCKET_STORE_FIELDS,
    )) {
        cell.byDuration[bucket] = (cell.byDuration[bucket] ?? 0) + row[field];
    }
    const hour = cell.byHour[row.hour];
    if (hour) {
        hour.calls += row.callsAnswered;
        hour.seconds += row.secondsAll;
    }
}

/** Часы хранилища за день → партиция звонков дня (чужие дни отброшены). */
export function callsPartitionFromStore(
    date: IsoDate,
    hours: readonly KpiCallHourInput[],
    builtAt: string,
): DigestCallsPartition {
    const byUser: Record<string, KpiDigestCallsDto> = {};
    let calls = 0;
    for (const row of hours) {
        if (row.day !== date || row.callsAnswered <= 0) continue;
        addStoredCallHour((byUser[String(row.userId)] ??= emptyCalls()), row);
        calls += row.callsAnswered;
    }
    return {
        date,
        byUser,
        // Звонков с сотрудником: строк без сотрудника хранилище не держит.
        rowsFetched: calls,
        // Обрезанную выгрузку хранилище не пишет вовсе.
        truncated: false,
        builtAt,
    };
}
