/**
 * Статистика звонков из хранилища показателей по дням (режим `on`): та же
 * форма ответа, что у `CallingStatisticUseCase` (6 бакетов CALLING_TYPES
 * на сотрудника с ID, у сотрудника без ID — пусто), счётчики — суммы часов
 * kpi_call_facts. Чистые функции.
 */
import type { KpiCallCounts } from '@lib/kpi-day-store';
import type { IBXUser } from 'src/modules/bitrix/domain/interfaces/bitrix.interface';
import type { DayStoreReportQuery } from '../../day-store/report-source/day-store-report.source';
import { CALL_BUCKET_FIELDS } from '../../day-store/calls/lib/call-hour-rollup.util';
import {
    CALLING_TYPES,
    type ICallingStatisticResult,
} from '../types/calling-statistic.type';

/** Источник сумм телефонии (DayStoreReportSource). */
export interface CallingStatisticStorePort {
    isOn(domain: string): Promise<boolean>;
    callCounts(
        query: DayStoreReportQuery,
    ): Promise<Map<number, KpiCallCounts> | null>;
}

/** Суммы по сотрудникам → результат статистики звонков (порядок отдела). */
export function callingResultsFromStore(
    departament: readonly IBXUser[],
    counts: ReadonlyMap<number, KpiCallCounts>,
): ICallingStatisticResult[] {
    return departament.map(user => ({
        user,
        userName: user.NAME ?? '',
        callings: user.ID
            ? CALLING_TYPES.map(type => ({
                  id: type.id,
                  action: type.action,
                  count:
                      counts.get(Number(user.ID))?.[
                          CALL_BUCKET_FIELDS[type.id]
                      ] ?? 0,
                  duration: 0,
              }))
            : [],
    }));
}
