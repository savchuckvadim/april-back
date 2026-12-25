/**
 * Неготовые дни ворот — двумя ответами: сам период отчёта и история до его
 * начала. История нужна только «К исполнению» (записи плана делаются
 * заранее): без неё события периода из хранилища верны, поэтому её
 * неготовность не отправляет в Битрикс весь отчёт (25.12, Воронеж: из-за 28
 * непройденных дней июня отчёт с сентября считался 168 с).
 */
import {
    KPI_DAY_SYNC_STATUS,
    shiftIsoDay,
    type KpiDaySyncRepository,
} from '@lib/kpi-day-store';
import { unreadyDays } from '../lib/day-store-readiness.util';
import {
    DAY_STORE_TOP_UP_SOURCES,
    type DayStoreTopUpKind,
} from '../lib/day-store-top-up-trust.util';

/** Что проверить: период (дни включительно) и сколько дней до него. */
export interface DayStoreGateDaysInput {
    domain: string;
    kind: DayStoreTopUpKind;
    from: string;
    to: string;
    historyDays: number;
}

/** Неготовые дни по возрастанию. */
export interface DayStoreGateUnreadyDays {
    /** Прошедшие дни периода (до вчерашнего включительно). */
    period: readonly string[];
    /** Прошедшие дни до начала периода; историю не просили — пусто. */
    history: readonly string[];
    /** Среди неготовых дней периода есть упавшая загрузка (для метрики). */
    periodFailed: boolean;
}

/** Неготовые прошедшие дни периода и истории — одним чтением состояний. */
export async function gateUnreadyDays(
    syncs: Pick<KpiDaySyncRepository, 'listRange'>,
    input: DayStoreGateDaysInput,
    portalId: bigint,
    today: string,
): Promise<DayStoreGateUnreadyDays> {
    const { domain, kind, from, to } = input;
    const checkFrom = shiftIsoDay(from, -input.historyDays);
    const closedTo = to < today ? to : shiftIsoDay(today, -1);
    if (checkFrom > closedTo) {
        return { period: [], history: [], periodFailed: false };
    }
    const states = await syncs.listRange(portalId, checkFrom, closedTo, kind);
    const unready = unreadyDays(
        domain,
        states,
        checkFrom,
        closedTo,
        DAY_STORE_TOP_UP_SOURCES[kind].graceMs,
    );
    return {
        period: unready.filter(day => day >= from),
        history: unready.filter(day => day < from),
        periodFailed: states.some(
            state =>
                state.day >= from && state.status === KPI_DAY_SYNC_STATUS.error,
        ),
    };
}
