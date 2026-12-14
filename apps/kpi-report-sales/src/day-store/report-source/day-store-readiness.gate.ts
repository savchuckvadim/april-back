import { Injectable } from '@nestjs/common';
import {
    KPI_DAY_SYNC_SOURCE,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    enumerateIsoDays,
    shiftIsoDay,
    type KpiDaySyncSource,
} from '@lib/kpi-day-store';
import { DayStoreCallsSyncService } from '../calls/services/day-store-calls-sync.service';
import { DayStoreCallsTopUpService } from '../calls/services/day-store-calls-top-up.service';
import { DAY_STORE_REPORT_REREAD_MAX_DAYS } from '../constants/day-store.const';
import { portalToday } from '../lib/day-store-clock.util';
import { unreadyDays } from '../lib/day-store-readiness.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../lib/day-store-sync.types';
import { DayStoreSyncService } from '../services/day-store-sync.service';
import { DayStoreTopUpService } from '../services/day-store-top-up.service';

/** Что читает отчёт из хранилища: записи «ОП KPI» или телефонию. */
export const DAY_STORE_REPORT_KIND = {
    events: 'events',
    calls: 'calls',
} as const;
export type DayStoreReportKind =
    (typeof DAY_STORE_REPORT_KIND)[keyof typeof DAY_STORE_REPORT_KIND];

/** Можно ли верить хранилищу за период. */
export interface DayStoreGateInput {
    domain: string;
    kind: DayStoreReportKind;
    /** Период отчёта, дни включительно. */
    from: string;
    to: string;
    /** Сколько дней ДО начала периода тоже должны быть готовы («К исполнению»). */
    historyDays: number;
    /** «Пересчитать»: сначала перечитать дни периода. */
    forceRefresh: boolean;
    now: Date;
}

export type DayStoreGateResult =
    | { ready: true; portalId: bigint }
    | { ready: false; reason: string };

/** Исходы загрузки, после которых данным нельзя верить. */
const FAILED: ReadonlySet<string> = new Set([
    DAY_STORE_SYNC_OUTCOME.error,
    DAY_STORE_SYNC_OUTCOME.locked,
    DAY_STORE_SYNC_OUTCOME.partial,
]);

const notReady = (reason: string): DayStoreGateResult => ({
    ready: false,
    reason,
});

/**
 * Готовность хранилища для отчёта (этап 2, режим `on`). Хранилищу верят,
 * когда:
 *  - каждый прошедший день периода (до вчерашнего включительно) и
 *    `historyDays` дней до начала — «готов» (полная загрузка без ошибки,
 *    начатая после конца дня; правило сверки);
 *  - период задевает сегодня — дочитка прошла (её троттлинг 5 минут; если
 *    последняя попытка за сегодня неудачна — не верим);
 *  - «Пересчитать» — дни периода (не длиннее 93) перечитаны без сбоев.
 * Иначе — причина словами (отчёт тогда считается из Битрикса). «Сегодня» —
 * по поясу портала. Загрузки — те же сервисы и замок, что у ночной задачи.
 */
@Injectable()
export class DayStoreReadinessGate {
    constructor(
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiDaySyncRepository,
        private readonly eventsSync: DayStoreSyncService,
        private readonly eventsTopUp: DayStoreTopUpService,
        private readonly callsSync: DayStoreCallsSyncService,
        private readonly callsTopUp: DayStoreCallsTopUpService,
    ) {}

    async prepare(input: DayStoreGateInput): Promise<DayStoreGateResult> {
        const { domain, from, to, historyDays, now } = input;
        const portalId = await this.portals.requirePortalId(domain);
        const today = portalToday(domain, now);
        if (input.forceRefresh) {
            const failure = await this.reread(input, today);
            if (failure) return notReady(failure);
        }
        const closedTo = to < today ? to : shiftIsoDay(today, -1);
        const checkFrom = shiftIsoDay(from, -historyDays);
        if (checkFrom <= closedTo) {
            const states = await this.syncs.listRange(
                portalId,
                checkFrom,
                closedTo,
                this.sources(input.kind).day,
            );
            const unready = unreadyDays(domain, states, checkFrom, closedTo);
            if (unready.length) {
                return notReady(
                    `не готово дней ${unready.length} (${unready.slice(0, 3).join(', ')}${unready.length > 3 ? ', …' : ''})`,
                );
            }
        }
        const needsToday =
            to >= today || (historyDays > 0 && shiftIsoDay(from, -1) >= today);
        if (needsToday) {
            const failure = await this.topUp(input, portalId, today);
            if (failure) return notReady(failure);
        }
        return { ready: true, portalId };
    }

    /** «Пересчитать»: полная загрузка дней периода до сегодня включительно. */
    private async reread(
        input: DayStoreGateInput,
        today: string,
    ): Promise<string | null> {
        const last = input.to < today ? input.to : today;
        if (input.from > last) return null;
        const days = enumerateIsoDays(input.from, last);
        if (days.length > DAY_STORE_REPORT_REREAD_MAX_DAYS) {
            return `«Пересчитать» за ${days.length} дней — длиннее ${DAY_STORE_REPORT_REREAD_MAX_DAYS}, считаем из Битрикса`;
        }
        const results =
            input.kind === DAY_STORE_REPORT_KIND.calls
                ? await this.callsSync.syncDays(input.domain, days)
                : await this.eventsSync.syncDays(input.domain, days);
        const failed = results.filter(result => FAILED.has(result.outcome));
        return failed.length
            ? `перечитка не удалась: ${failed.map(describe).join('; ')}`
            : null;
    }

    /** Дочитка перед счётом; троттлинг — верим, только если последняя попытка удачна. */
    private async topUp(
        input: DayStoreGateInput,
        portalId: bigint,
        today: string,
    ): Promise<string | null> {
        const result =
            input.kind === DAY_STORE_REPORT_KIND.calls
                ? await this.callsTopUp.topUp(input.domain)
                : await this.eventsTopUp.topUp(input.domain);
        if (FAILED.has(result.outcome)) {
            return `дочитка не удалась: ${describe(result)}`;
        }
        if (result.outcome !== DAY_STORE_SYNC_OUTCOME.throttled) return null;
        const sources = this.sources(input.kind);
        const [success, failure] = await Promise.all([
            this.syncs.findDay(portalId, today, sources.cursor),
            this.syncs.findDay(portalId, today, sources.error),
        ]);
        const successAt = success?.attemptedAt?.getTime() ?? null;
        const failureAt = failure?.attemptedAt?.getTime() ?? null;
        if (successAt === null) return 'дочитки за сегодня ещё не было';
        return failureAt !== null && failureAt > successAt
            ? 'последняя дочитка за сегодня неудачна'
            : null;
    }

    private sources(kind: DayStoreReportKind): {
        day: KpiDaySyncSource;
        cursor: KpiDaySyncSource;
        error: KpiDaySyncSource;
    } {
        return kind === DAY_STORE_REPORT_KIND.calls
            ? {
                  day: KPI_DAY_SYNC_SOURCE.calls,
                  cursor: KPI_DAY_SYNC_SOURCE.callsTopup,
                  error: KPI_DAY_SYNC_SOURCE.callsTopupError,
              }
            : {
                  day: KPI_DAY_SYNC_SOURCE.events,
                  cursor: KPI_DAY_SYNC_SOURCE.topup,
                  error: KPI_DAY_SYNC_SOURCE.topupError,
              };
    }
}

const describe = (result: DayStoreDayResult): string =>
    `${result.day} ${result.outcome}${result.message ? ` (${result.message})` : ''}`;
