import {
    enumerateIsoDays,
    shiftIsoDay,
    type KpiDaySyncState,
    type KpiEventFactRecord,
} from '@lib/kpi-day-store';
import { DayStoreReadinessGate } from '../../../day-store/report-source/day-store-readiness.gate';
import { DayStoreReportSource } from '../../../day-store/report-source/day-store-report.source';
import { DayStoreTopUpRegistry } from '../../../day-store/services/day-store-top-up-registry.service';

/** 25.12.2026 10:00 по Москве. */
export const STORE_DUE_NOW = new Date('2026-12-25T07:00:00Z');
const YESTERDAY = '2026-12-24';
/** Начало истории «К исполнению»: 90 дней до периода с 1 сентября. */
export const STORE_DUE_HISTORY_FROM = '2026-06-03';

export interface MemoryDayStoreOptions {
    /** С какого дня хранилище заполнено (до вчерашнего включительно). */
    readyFrom?: string;
    /** Неготовые дни внутри заполненного. */
    missingDays?: readonly string[];
}

const record = (
    elementId: number,
    eventAction: string,
    planDay: string | null = null,
): KpiEventFactRecord => ({
    elementId,
    eventAt: '2026-12-10 10:00:00',
    eventDay: '2026-12-10',
    planDay,
    responsibleId: 1,
    eventType: 'call',
    eventAction,
    clientType: null,
    tags: [],
    companyId: null,
    leadId: null,
    dealId: null,
});

/** В базе: 3 звонка периода и 2 дела на период. */
const EVENTS = [record(1, 'done'), record(2, 'done'), record(3, 'done')];
const PLANNED = [
    record(4, 'plan', '2026-12-26'),
    record(5, 'pound', '2026-12-27'),
];

/** День с полной загрузкой после своего конца. */
const readyDay = (day: string): KpiDaySyncState => ({
    day,
    source: 'events',
    status: 'ok',
    rowsCount: 1,
    syncedAt: new Date(`${shiftIsoDay(day, 1)}T03:00:00Z`),
    attemptedAt: null,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
});

/** Настоящий источник хранилища: ворота, дни и записи — в памяти. */
export const memoryDayStore = ({
    readyFrom = STORE_DUE_HISTORY_FROM,
    missingDays = [],
}: MemoryDayStoreOptions) => {
    const missing = new Set(missingDays);
    const states = enumerateIsoDays(readyFrom, YESTERDAY)
        .filter(day => !missing.has(day))
        .map(readyDay);
    const syncs = {
        listRange: jest.fn((_portal: bigint, from: string, to: string) =>
            Promise.resolve(
                states.filter(state => state.day >= from && state.day <= to),
            ),
        ),
        // Удачная дочитка минуту назад: ворота верят сразу.
        findDay: jest.fn((_portal: bigint, day: string, source: string) =>
            Promise.resolve(
                source === 'topup'
                    ? {
                          ...readyDay(day),
                          source,
                          attemptedAt: new Date(
                              STORE_DUE_NOW.getTime() - 60_000,
                          ),
                      }
                    : null,
            ),
        ),
    };
    const facts = {
        findByEventDays: jest.fn(() => Promise.resolve(EVENTS)),
        findByPlanDays: jest.fn(() => Promise.resolve(PLANNED)),
    };
    const topUp = { topUp: jest.fn() };
    const gate = new DayStoreReadinessGate(
        { requirePortalId: () => Promise.resolve(1n) } as never,
        syncs as never,
        new DayStoreTopUpRegistry(topUp as never, topUp as never),
        { holder: () => Promise.resolve(null) } as never,
    );
    const source = new DayStoreReportSource(
        { mode: () => Promise.resolve('on') } as never,
        gate,
        facts as never,
        {} as never,
        { inProgress: () => Promise.resolve(false) } as never,
    );
    return { source, syncs, facts };
};
