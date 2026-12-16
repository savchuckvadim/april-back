/**
 * Эфирное время из хранилища показателей по дням (режим `on`): суммы
 * часов kpi_call_facts в той же форме, что у `AirtimeStatisticUseCase`.
 * Правила колонок — те же, что у эфира: звонок — длительность > 0 любого
 * типа (`calls_answered`), секунды — всех типов (`seconds_all`), входящие —
 * CALL_TYPE 2 и 3, исходящие — 1 и 4. День — по поясу портала.
 */
import { isIsoDay, type KpiCallCounts } from '@lib/kpi-day-store';
import { DAY_STORE_REPORT_LABEL } from '../../day-store/constants/day-store.const';
import { portalToday } from '../../day-store/lib/day-store-clock.util';
import type { CallingStatisticStorePort } from '../../report/lib/calling-statistic-from-store.util';
import type {
    AirtimeMonthCell,
    IAirtimeStatisticResult,
    IAirtimeUser,
} from '../types/airtime-statistic.type';
import { cellsToUserResults } from './airtime-cell.util';

/** Суммы хранилища → ячейка эфира сотрудника. */
export const airtimeCellOf = (counts: KpiCallCounts): AirtimeMonthCell => ({
    callsCount: counts.callsAnswered,
    airtimeSeconds: counts.secondsAll,
    incoming: { count: counts.callsIn, seconds: counts.secondsIn },
    outgoing: { count: counts.callsOut, seconds: counts.secondsOut },
});

/** Хранилище для эфира: как у статистики звонков плюс «идёт перечитка». */
export interface AirtimeStorePort extends CallingStatisticStorePort {
    rereading(
        query: { domain: string; from: string; to: string; now?: Date },
        kind: 'calls',
    ): Promise<boolean>;
}

/** Что просит эфир: портал, период, отдел, «Пересчитать». */
export interface StoredAirtimeQuery {
    domain: string;
    dateFrom: string;
    dateTo: string;
    departament: readonly IAirtimeUser[];
    forceRefresh?: boolean;
    now?: Date;
}

/**
 * Эфир из хранилища или null (считаем как раньше). Только период целиком
 * в прошлом и без времени на краях: эфир отвечает из HTTP-запроса, а
 * сегодняшний день требует дочитки из Битрикса. «Пересчитать» — свежие
 * числа старым путём, телефония перечитывается в очереди хранилища; пока
 * эта перечитка идёт, эфир за период тоже считается из Битрикса.
 */
export async function storedAirtime(
    store: AirtimeStorePort | undefined,
    query: StoredAirtimeQuery,
): Promise<IAirtimeStatisticResult | null> {
    const { domain, dateFrom, dateTo } = query;
    // Границы с временем — срез по часам, которого у хранилища нет.
    if (!store || !isIsoDay(dateFrom) || !isIsoDay(dateTo)) return null;
    const now = query.now ?? new Date();
    if (dateTo >= portalToday(domain, now)) return null;
    if (!(await store.isOn(domain))) return null;
    if (query.forceRefresh === true) {
        await store.requestReread(
            { domain, from: dateFrom, to: dateTo, now },
            'calls',
        );
        return null;
    }
    const period = { domain, from: dateFrom, to: dateTo, now };
    if (await store.rereading(period, 'calls')) return null;
    const counts = await store.callCounts({
        domain,
        from: dateFrom,
        to: dateTo,
        userIds: query.departament.map(user => user.ID),
        now,
        label: DAY_STORE_REPORT_LABEL.airtime,
    });
    if (!counts) return null;
    const cells = new Map(
        [...counts].map(([userId, value]) => [userId, airtimeCellOf(value)]),
    );
    return {
        users: cellsToUserResults(cells, query.departament),
        rowsFetched: 0,
        truncated: false,
    };
}
