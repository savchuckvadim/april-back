import { Injectable, Logger } from '@nestjs/common';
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
    DAY_STORE_LOCK_REREAD_KINDS,
    DAY_STORE_REPORT_CLOSED_TOP_UP_MAX_WAIT_MS,
    DAY_STORE_REPORT_TOP_UP_WAIT_MS,
} from '../constants/day-store.const';
import { portalToday } from '../lib/day-store-clock.util';
import { describeLockHolder } from '../lib/day-store-lock-value.util';
import { unreadyDays } from '../lib/day-store-readiness.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../lib/day-store-sync.types';
import { DayStoreLockService } from '../services/day-store-lock.service';
import { DayStoreTopUpService } from '../services/day-store-top-up.service';
import { DayStoreTopUpFlights } from './day-store-top-up-flights';
import {
    DAY_STORE_TOP_UP_PLAN,
    lastAttemptFailed,
    topUpPlan,
    type DayStoreTopUpAttempts,
} from './day-store-top-up-plan.util';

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

const LAST_FAILED_REASON = 'последняя дочитка за сегодня неудачна' as const;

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
 *  - есть свежая удачная дочитка: у записей — для любого периода (правки
 *    прошлых записей), у телефонии — если период задевает сегодня (её окно
 *    — только сегодня); правила свежести — `topUp`.
 * Иначе — причина словами (отчёт тогда считается из Битрикса). «Сегодня» —
 * по поясу портала. «Пересчитать» здесь не перечитывает — перечитка идёт
 * джобой очереди хранилища (`DayStoreReportSource.requestReread`).
 */
@Injectable()
export class DayStoreReadinessGate {
    private readonly logger = new Logger(DayStoreReadinessGate.name);
    /** Дочитки, запущенные отчётами этого процесса, — по виду источника. */
    private readonly flights: Record<DayStoreReportKind, DayStoreTopUpFlights>;

    constructor(
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiDaySyncRepository,
        eventsTopUp: DayStoreTopUpService,
        callsTopUp: DayStoreCallsTopUpService,
        private readonly locks: DayStoreLockService,
    ) {
        const options = { noLockWait: true };
        this.flights = {
            events: new DayStoreTopUpFlights(
                'дочитка',
                domain => eventsTopUp.topUp(domain, options),
                this.logger,
            ),
            calls: new DayStoreTopUpFlights(
                'дочитка звонков',
                domain => callsTopUp.topUp(domain, options),
                this.logger,
            ),
        };
    }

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
     * Дочитка перед счётом — отчёт не стоит за долгой дочиткой: удачная за
     * сегодня не старше 15 минут — верим сразу (старше 5 или после неё
     * недавняя неудача — дочитка в фоне для следующего отчёта); свежей нет
     * — ждём дочитку (свою или идущую) не дольше 20 с (закрытый период —
     * до 90 с: его полный счёт из Битрикса дольше), не успела — из
     * Битрикса, она доходит в фоне. Неудача последней попытки меньше 5
     * минут назад без удачной за 15 минут — не верим. Замок занят долгой
     * работой — «идёт загрузка» (в причине — кто держит).
     */
    private async topUp(
        input: DayStoreGateInput,
        portalId: bigint,
        today: string,
    ): Promise<string | null> {
        const flights = this.flights[input.kind];
        const attempts = await this.attempts(input.kind, portalId, today);
        switch (topUpPlan(attempts, input.now)) {
            case DAY_STORE_TOP_UP_PLAN.trust:
                return this.rereadRunning(input);
            case DAY_STORE_TOP_UP_PLAN.trustAndRefresh: {
                const rereading = await this.rereadRunning(input);
                if (!rereading) void flights.start(input.domain);
                return rereading;
            }
            case DAY_STORE_TOP_UP_PLAN.failed:
                return LAST_FAILED_REASON;
            case DAY_STORE_TOP_UP_PLAN.wait:
                break;
        }
        const waitMs =
            input.to < today
                ? DAY_STORE_REPORT_CLOSED_TOP_UP_MAX_WAIT_MS
                : DAY_STORE_REPORT_TOP_UP_WAIT_MS;
        const result = await flights.within(input.domain, waitMs);
        if (result === null) {
            return `дочитка идёт дольше ${waitMs / 1000} с — досчитает в фоне`;
        }
        if (result.outcome === DAY_STORE_SYNC_OUTCOME.busy) {
            return result.message ?? DAY_STORE_BUSY_REASON;
        }
        if (FAILED.has(result.outcome)) {
            return `дочитка не удалась: ${describe(result)}`;
        }
        if (result.outcome !== DAY_STORE_SYNC_OUTCOME.throttled) return null;
        // Попытку сделала соседка: верим, только если последняя удачна.
        const after = await this.attempts(input.kind, portalId, today);
        if (after.success === null) return 'дочитки за сегодня ещё не было';
        return lastAttemptFailed(after) ? LAST_FAILED_REASON : null;
    }

    /**
     * Свежей удачной дочитке не верим, пока замок держит перечитка дней по
     * просьбе человека (`DAY_STORE_LOCK_REREAD_KINDS`): числа в хранилище
     * ещё старые. Ожидание дочитки это видит само (исход «занято»).
     */
    private async rereadRunning(
        input: DayStoreGateInput,
    ): Promise<string | null> {
        const holder = await this.locks.holder(input.domain);
        if (!holder || !DAY_STORE_LOCK_REREAD_KINDS.includes(holder.kind)) {
            return null;
        }
        return `${DAY_STORE_BUSY_REASON} (${describeLockHolder(holder, input.now)})`;
    }

    /** Моменты последней удачной и неудачной дочитки за сегодня. */
    private async attempts(
        kind: DayStoreReportKind,
        portalId: bigint,
        today: string,
    ): Promise<DayStoreTopUpAttempts> {
        const sources = SOURCES[kind];
        const [success, failure] = await Promise.all([
            this.syncs.findDay(portalId, today, sources.cursor),
            this.syncs.findDay(portalId, today, sources.error),
        ]);
        return {
            success: success?.attemptedAt ?? null,
            failure: failure?.attemptedAt ?? null,
        };
    }
}

/** Исход дочитки словами: день (если есть), исход, сообщение. */
const describe = (result: DayStoreDayResult): string =>
    [result.day, result.outcome].filter(Boolean).join(' ') +
    (result.message ? ` (${result.message})` : '');
