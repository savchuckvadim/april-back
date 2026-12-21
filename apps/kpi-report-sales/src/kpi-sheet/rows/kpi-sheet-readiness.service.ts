import { Injectable, Logger } from '@nestjs/common';
import {
    KPI_DAY_SYNC_SOURCE,
    KpiDaySyncRepository,
    shiftIsoDay,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import { KPI_SHEET_LOG_TAG } from '@lib/kpi-sheet';
import { DayStoreCallsTopUpService } from '../../day-store/calls/services/day-store-calls-top-up.service';
import {
    DAY_STORE_CALLS_READY_GRACE_MS,
    DAY_STORE_CHECK_DUE_HISTORY_DAYS,
} from '../../day-store/constants/day-store.const';
import { unreadyDays } from '../../day-store/lib/day-store-readiness.util';
import { DayStoreTopUpService } from '../../day-store/services/day-store-top-up.service';
import {
    KPI_SHEET_TODAY_CALLS_OUTCOMES,
    KPI_SHEET_TODAY_EVENTS_OUTCOMES,
} from '../constants/kpi-sheet-app.const';

/** Можно ли верить хранилищу за день. */
export interface KpiSheetDayReadiness {
    /** Записи «ОП KPI» дня готовы — без них день не пишется. */
    events: boolean;
    /** Телефония дня готова — иначе звонки и эфир пустые. */
    calls: boolean;
    /** Готовы 90 дней до дня — «К исполнению» считается. */
    dueReady: boolean;
}

const readySet = (
    domain: string,
    states: readonly KpiDaySyncState[],
    days: readonly string[],
    graceMs = 0,
): Set<string> => {
    const sorted = [...days].sort();
    const unready = new Set(
        unreadyDays(
            domain,
            states,
            sorted[0],
            sorted[sorted.length - 1],
            graceMs,
        ),
    );
    return new Set(days.filter(day => !unready.has(day)));
};

/**
 * Готовность дней хранилища для листа — без Битрикса для прошедших дней:
 * у дня есть полная загрузка без ошибки после его конца (у телефонии — с
 * запасом 2 ч), как у сверки и отчёта из хранилища. Сегодня готовым не
 * бывает: сначала дочитка хранилища (его же механизм, не чаще раза в 5
 * минут), и сегодняшнему дню верим после удачной дочитки. «К исполнению»
 * — только при готовых 90 днях до дня (записи плана делаются заранее).
 */
@Injectable()
export class KpiSheetReadinessService {
    private readonly logger = new Logger(KpiSheetReadinessService.name);

    constructor(
        private readonly syncs: KpiDaySyncRepository,
        private readonly topUps: DayStoreTopUpService,
        private readonly callsTopUps: DayStoreCallsTopUpService,
    ) {}

    async check(
        domain: string,
        portalId: bigint,
        days: readonly string[],
        today: string,
    ): Promise<Map<string, KpiSheetDayReadiness>> {
        const result = new Map<string, KpiSheetDayReadiness>();
        if (!days.length) return result;
        const sorted = [...days].sort();
        const from = sorted[0];
        const to = sorted[sorted.length - 1];
        const historyFrom = shiftIsoDay(
            from,
            -DAY_STORE_CHECK_DUE_HISTORY_DAYS,
        );
        const events = await this.syncs.listRange(
            portalId,
            historyFrom,
            to,
            KPI_DAY_SYNC_SOURCE.events,
        );
        const calls = await this.syncs.listRange(
            portalId,
            from,
            to,
            KPI_DAY_SYNC_SOURCE.calls,
        );
        const eventsReady = readySet(domain, events, days);
        const callsReady = readySet(
            domain,
            calls,
            days,
            DAY_STORE_CALLS_READY_GRACE_MS,
        );
        const todayFresh = days.includes(today)
            ? await this.topUpToday(domain)
            : { events: false, calls: false };
        for (const day of days) {
            const isToday = day === today;
            result.set(day, {
                events: isToday ? todayFresh.events : eventsReady.has(day),
                calls: isToday ? todayFresh.calls : callsReady.has(day),
                dueReady:
                    unreadyDays(
                        domain,
                        events,
                        shiftIsoDay(day, -DAY_STORE_CHECK_DUE_HISTORY_DAYS),
                        shiftIsoDay(day, -1),
                    ).length === 0,
            });
        }
        return result;
    }

    /** Дочитка сегодняшнего дня: записи, затем телефония (по одному). */
    private async topUpToday(
        domain: string,
    ): Promise<{ events: boolean; calls: boolean }> {
        const events = await this.topUps.topUp(domain);
        const calls = await this.callsTopUps.topUp(domain);
        const fresh = {
            events: KPI_SHEET_TODAY_EVENTS_OUTCOMES.includes(events.outcome),
            calls: KPI_SHEET_TODAY_CALLS_OUTCOMES.includes(calls.outcome),
        };
        if (!fresh.events || !fresh.calls) {
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} ${domain}: дочитка сегодняшнего дня — записи ${events.outcome}, звонки ${calls.outcome}`,
            );
        }
        return fresh;
    }
}
