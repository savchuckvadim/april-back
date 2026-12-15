import { Injectable } from '@nestjs/common';
import {
    KPI_DAY_SYNC_SOURCE,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    shiftIsoDay,
    type KpiDaySyncSource,
} from '@lib/kpi-day-store';
import { DayStoreCallsTopUpService } from '../calls/services/day-store-calls-top-up.service';
import {
    DAY_STORE_BUSY_REASON,
    DAY_STORE_CALLS_READY_GRACE_MS,
} from '../constants/day-store.const';
import { portalToday } from '../lib/day-store-clock.util';
import { unreadyDays } from '../lib/day-store-readiness.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../lib/day-store-sync.types';
import { DayStoreTopUpService } from '../services/day-store-top-up.service';

/** Что читает отчёт из хранилища: записи «ОП KPI» или телефонию. */
export const DAY_STORE_REPORT_KIND = {
    events: KPI_DAY_SYNC_SOURCE.events,
    calls: KPI_DAY_SYNC_SOURCE.calls,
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
    now: Date;
}

export type DayStoreGateResult =
    | { ready: true; portalId: bigint }
    | { ready: false; reason: string };

/** Исходы дочитки, после которых данным нельзя верить. */
const FAILED: ReadonlySet<string> = new Set([
    DAY_STORE_SYNC_OUTCOME.error,
    DAY_STORE_SYNC_OUTCOME.locked,
    DAY_STORE_SYNC_OUTCOME.partial,
    DAY_STORE_SYNC_OUTCOME.deferred,
    DAY_STORE_SYNC_OUTCOME.unavailable,
]);

const notReady = (reason: string): DayStoreGateResult => ({
    ready: false,
    reason,
});

/** Строки состояния источника: дни, курсор дочитки и её неудачи. */
const SOURCES: Record<
    DayStoreReportKind,
    { cursor: KpiDaySyncSource; error: KpiDaySyncSource; graceMs: number }
> = {
    events: {
        cursor: KPI_DAY_SYNC_SOURCE.topup,
        error: KPI_DAY_SYNC_SOURCE.topupError,
        graceMs: 0,
    },
    calls: {
        cursor: KPI_DAY_SYNC_SOURCE.callsTopup,
        error: KPI_DAY_SYNC_SOURCE.callsTopupError,
        graceMs: DAY_STORE_CALLS_READY_GRACE_MS,
    },
};

/**
 * Готовность хранилища для отчёта (этап 2, режим `on`). Хранилищу верят,
 * когда:
 *  - каждый прошедший день периода (до вчерашнего включительно) и
 *    `historyDays` дней до начала — «готов» (полная загрузка без ошибки,
 *    начатая после конца дня; у телефонии — ещё + 2 часа на длину звонка);
 *  - дочитка прошла: у записей — для любого периода (правки прошлых
 *    записей), у телефонии — если период задевает сегодня (её окно — только
 *    сегодня); троттлинг 5 минут, последняя попытка за сегодня неудачна — не
 *    верим.
 * Иначе — причина словами (отчёт тогда считается из Битрикса). «Сегодня» —
 * по поясу портала. «Пересчитать» здесь не перечитывает — перечитка идёт
 * джобой очереди хранилища (`DayStoreReportSource.requestReread`).
 */
@Injectable()
export class DayStoreReadinessGate {
    constructor(
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiDaySyncRepository,
        private readonly eventsTopUp: DayStoreTopUpService,
        private readonly callsTopUp: DayStoreCallsTopUpService,
    ) {}

    async prepare(input: DayStoreGateInput): Promise<DayStoreGateResult> {
        const { domain, from, to, historyDays, now, kind } = input;
        const portalId = await this.portals.requirePortalId(domain);
        const today = portalToday(domain, now);
        const sources = SOURCES[kind];
        const closedTo = to < today ? to : shiftIsoDay(today, -1);
        const checkFrom = shiftIsoDay(from, -historyDays);
        if (checkFrom <= closedTo) {
            const states = await this.syncs.listRange(
                portalId,
                checkFrom,
                closedTo,
                kind,
            );
            const unready = unreadyDays(
                domain,
                states,
                checkFrom,
                closedTo,
                sources.graceMs,
            );
            if (unready.length) {
                return notReady(
                    `не готово дней ${unready.length} (${unready.slice(0, 3).join(', ')}${unready.length > 3 ? ', …' : ''})`,
                );
            }
        }
        const needsTopUp =
            kind === DAY_STORE_REPORT_KIND.events ||
            to >= today ||
            (historyDays > 0 && shiftIsoDay(from, -1) >= today);
        if (needsTopUp) {
            const failure = await this.topUp(input, portalId, today);
            if (failure) return notReady(failure);
        }
        return { ready: true, portalId };
    }

    /**
     * Дочитка перед счётом — замок не ждём: занят, значит идёт загрузка,
     * отчёт из Битрикса. Троттлинг — верим, только если последняя попытка
     * удачна.
     */
    private async topUp(
        input: DayStoreGateInput,
        portalId: bigint,
        today: string,
    ): Promise<string | null> {
        const options = { noLockWait: true };
        const result =
            input.kind === DAY_STORE_REPORT_KIND.calls
                ? await this.callsTopUp.topUp(input.domain, options)
                : await this.eventsTopUp.topUp(input.domain, options);
        if (result.outcome === DAY_STORE_SYNC_OUTCOME.busy) {
            return DAY_STORE_BUSY_REASON;
        }
        if (FAILED.has(result.outcome)) {
            return `дочитка не удалась: ${describe(result)}`;
        }
        if (result.outcome !== DAY_STORE_SYNC_OUTCOME.throttled) return null;
        const sources = SOURCES[input.kind];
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
}

const describe = (result: DayStoreDayResult): string =>
    `${result.day} ${result.outcome}${result.message ? ` (${result.message})` : ''}`;
