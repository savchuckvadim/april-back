/**
 * Статистика звонков из хранилища показателей по дням (режим `on`): та же
 * форма ответа, что у `CallingStatisticUseCase` (6 бакетов CALLING_TYPES
 * на сотрудника с ID, у сотрудника без ID — пусто), счётчики — суммы часов
 * kpi_call_facts. Чистые функции.
 */
import type { KpiCallCounts } from '@lib/kpi-day-store';
import type { DayStoreGateWait } from '../../day-store/constants/day-store-gate.const';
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
    requestReread(
        query: Pick<DayStoreReportQuery, 'domain' | 'from' | 'to' | 'now'>,
        kind: 'calls',
    ): Promise<void>;
}

/** Запрос расчёта: «Пересчитать» и режим хранилища из задачи воркера. */
export interface CallsStoreRequest {
    forceRefresh?: boolean;
    /** Режим `on` (из задачи); не задан — читается из настройки портала. */
    dayStore?: boolean;
    /** Сколько ждать идущую дочитку; не задано — коротко (HTTP). */
    topUpWait?: DayStoreGateWait;
    now?: Date;
}

/**
 * Суммы телефонии для статистики звонков и эфира: режим `on` и хранилищу
 * можно верить — суммы, иначе null (считаем из Битрикса). «Пересчитать» —
 * свежие числа из Битрикса сразу, телефония перечитывается джобой очереди
 * хранилища. `dayStore` — для хвоста ключа кэша.
 */
export async function storedCallCounts(
    store: CallingStatisticStorePort | undefined,
    request: CallsStoreRequest,
    query: DayStoreReportQuery,
): Promise<{
    dayStore: boolean;
    counts: Map<number, KpiCallCounts> | null;
}> {
    const dayStore =
        request.dayStore ?? (await store?.isOn(query.domain)) ?? false;
    if (!dayStore || !store) return { dayStore, counts: null };
    if (request.forceRefresh === true) {
        await store.requestReread(query, 'calls');
        return { dayStore, counts: null };
    }
    return {
        dayStore,
        counts: await store.callCounts({
            ...query,
            topUpWait: request.topUpWait ?? query.topUpWait,
        }),
    };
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
