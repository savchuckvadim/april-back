import { Injectable } from '@nestjs/common';
import {
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    shiftIsoDay,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_GATE_WAIT,
    gateWaitExpiredReason,
    type DayStoreGateWait,
} from '../constants/day-store-gate.const';
import {
    DAY_STORE_BUSY_REASON,
    DAY_STORE_LOCK_REREAD_KINDS,
} from '../constants/day-store.const';
import { portalToday } from '../lib/day-store-clock.util';
import { describeLockHolder } from '../lib/day-store-lock-value.util';
import { describeUnreadyDays } from '../lib/day-store-readiness.util';
import type { DayStoreDayResult } from '../lib/day-store-sync.types';
import {
    DAY_STORE_TOP_UP_KIND,
    DAY_STORE_TOP_UP_VERDICT,
    readTopUpAttempts,
    throttledTopUpTrusted,
    topUpVerdict,
} from '../lib/day-store-top-up-trust.util';
import { DAY_STORE_GATE_REASON, type DayStoreGateReason } from '../metrics';
import { DayStoreLockService } from '../services/day-store-lock.service';
import { DayStoreTopUpRegistry } from '../services/day-store-top-up-registry.service';
import { gateUnreadyDays } from './day-store-gate-days';
import {
    earlyGateAnswer,
    type DayStoreGateResult,
    type DayStoreGateSettled,
} from './day-store-gate-early';
import {
    DAY_STORE_TOP_UP_PLAN,
    topUpPlan,
    type DayStoreTopUpAttempts,
} from './day-store-top-up-plan.util';
import { awaitTopUp, reportWaitMs } from './day-store-top-up-wait';

/** Что читает отчёт из хранилища: записи «ОП KPI» или телефонию. */
export const DAY_STORE_REPORT_KIND = DAY_STORE_TOP_UP_KIND;
export type DayStoreReportKind =
    (typeof DAY_STORE_REPORT_KIND)[keyof typeof DAY_STORE_REPORT_KIND];

/** Можно ли верить хранилищу за период. */
export interface DayStoreGateInput {
    domain: string;
    kind: DayStoreReportKind;
    /** Период отчёта, дни включительно. */
    from: string;
    to: string;
    /** Дней ДО периода («К исполнению»): отдельный ответ `unreadyHistory`. */
    historyDays: number;
    now: Date;
    /** Сколько ждать дочитку: долго — только очередь отчёта, иначе коротко. */
    wait: DayStoreGateWait;
    /**
     * Отчёт по частям (только с `long`): дочитка идёт дольше ~3 с — ранний
     * ответ числами последней удачной дочитки (`earlyGateAnswer`). Не задано
     * — как раньше.
     */
    early?: boolean;
    /** Причина решения кодом — метрикам (словами она в ответе). */
    onReason?: (reason: DayStoreGateReason) => void;
}

export type {
    DayStoreGateProvisional,
    DayStoreGateResult,
    DayStoreGateSettled,
} from './day-store-gate-early';

const LAST_FAILED_REASON = 'последняя дочитка за сегодня неудачна' as const;

const notReady = (
    input: DayStoreGateInput,
    code: DayStoreGateReason,
    reason: string,
): DayStoreGateSettled => {
    input.onReason?.(code);
    return { ready: false, reason };
};

/**
 * Готовность хранилища для отчёта (этап 2, режим `on`). Хранилищу верят,
 * когда:
 *  - каждый прошедший день периода (до вчерашнего включительно) «готов»
 *    (полная загрузка без ошибки, начатая после конца дня; у телефонии —
 *    ещё + 2 часа на длину звонка);
 *  - есть свежая удачная дочитка: у записей — для любого периода (правки
 *    прошлых записей), у телефонии — если период задевает сегодня (её окно
 *    — только сегодня); правила свежести — `topUp`.
 * Иначе — причина словами (отчёт тогда считается из Битрикса). Дни истории
 * до периода — отдельный ответ `unreadyHistory`: без них из Битрикса
 * считается только «К исполнению» (`gateUnreadyDays`). «Сегодня» — по поясу
 * портала. «Пересчитать» здесь не перечитывает — перечитка идёт джобой
 * очереди хранилища (`DayStoreReportSource.requestReread`).
 */
@Injectable()
export class DayStoreReadinessGate {
    constructor(
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiDaySyncRepository,
        private readonly registry: DayStoreTopUpRegistry,
        private readonly locks: DayStoreLockService,
    ) {}

    async prepare(input: DayStoreGateInput): Promise<DayStoreGateResult> {
        const { domain, from, to, historyDays, now, kind } = input;
        const portalId = await this.portals.requirePortalId(domain);
        const today = portalToday(domain, now);
        const { period, history, periodFailed } = await gateUnreadyDays(
            this.syncs,
            input,
            portalId,
            today,
        );
        if (period.length) {
            return notReady(
                input,
                periodFailed
                    ? DAY_STORE_GATE_REASON.daysError
                    : DAY_STORE_GATE_REASON.daysMissing,
                `не готово дней ${describeUnreadyDays(period)}`,
            );
        }
        const needsTopUp =
            kind === DAY_STORE_REPORT_KIND.events ||
            to >= today ||
            (historyDays > 0 && shiftIsoDay(from, -1) >= today);
        const result: DayStoreGateResult = needsTopUp
            ? await this.topUp(input, portalId, today)
            : { ready: true, portalId };
        return result.ready && history.length
            ? { ...result, unreadyHistory: history }
            : result;
    }

    /**
     * Дочитка перед счётом — отчёт не стоит за долгой дочиткой: удачная за
     * сегодня не старше 15 минут — верим сразу (старше 5 или после неё
     * недавняя неудача — дочитка в фоне для следующего отчёта); свежей нет
     * — ждём дочитку (свою или идущую): отчёт до 180 с (любой период:
     * полный счёт месяца из Битрикса тяжелее ожидания; только очередь
     * отчёта), остальные до 20 с (закрытый день — 90 с); не успела — из Битрикса, она доходит в фоне. Неудача последней попытки меньше 5
     * минут назад без удачной за 15 минут — не верим. Замок занят долгой
     * работой — «идёт загрузка» (в причине — кто держит). Отчёт по частям
     * (`early`) ждёт дочитку не дольше ~3 с и берёт числа последней удачной
     * (`earlyGateAnswer`, границы — там).
     */
    private async topUp(
        input: DayStoreGateInput,
        portalId: bigint,
        today: string,
    ): Promise<DayStoreGateResult> {
        const verdict = (rereading: string | null): DayStoreGateSettled =>
            rereading
                ? notReady(input, DAY_STORE_GATE_REASON.rereading, rereading)
                : { ready: true, portalId };
        const flights = this.registry.of(input.kind);
        const attempts = await this.attempts(input.kind, portalId, today);
        switch (topUpPlan(attempts, input.now)) {
            case DAY_STORE_TOP_UP_PLAN.trust:
                return verdict(await this.rereadRunning(input));
            case DAY_STORE_TOP_UP_PLAN.trustAndRefresh: {
                const rereading = await this.rereadRunning(input);
                if (!rereading) void flights.start(input.domain);
                return verdict(rereading);
            }
            case DAY_STORE_TOP_UP_PLAN.failed:
                return notReady(
                    input,
                    DAY_STORE_GATE_REASON.topUpFailed,
                    LAST_FAILED_REASON,
                );
            case DAY_STORE_TOP_UP_PLAN.wait:
                break;
        }
        const settled = this.settle(input, portalId, today);
        if (!input.early || input.wait !== DAY_STORE_GATE_WAIT.long) {
            return settled;
        }
        return earlyGateAnswer(
            {
                domain: input.domain,
                kind: input.kind,
                portalId,
                today,
                now: input.now,
            },
            settled,
            { syncs: this.syncs, rereading: () => this.rereadRunning(input) },
        );
    }

    /** Ждёт дочитку (не дольше срока) и решает, верить ли ей. */
    private async settle(
        input: DayStoreGateInput,
        portalId: bigint,
        today: string,
    ): Promise<DayStoreGateSettled> {
        const { topUpFailed, waitExpired, busy, toppedUp } =
            DAY_STORE_GATE_REASON;
        const waitMs = reportWaitMs(input, today);
        const result = await awaitTopUp(
            input,
            waitMs,
            this.registry.of(input.kind),
            this.locks,
        );
        if (result === null) {
            return notReady(input, waitExpired, gateWaitExpiredReason(waitMs));
        }
        const trusted = (): DayStoreGateSettled => {
            input.onReason?.(toppedUp);
            return { ready: true, portalId };
        };
        // Общее правило доверия с записью в Google-таблицу.
        switch (topUpVerdict(result.outcome)) {
            case DAY_STORE_TOP_UP_VERDICT.busy:
                return notReady(
                    input,
                    busy,
                    result.message ?? DAY_STORE_BUSY_REASON,
                );
            case DAY_STORE_TOP_UP_VERDICT.failed:
                return notReady(
                    input,
                    topUpFailed,
                    `дочитка не удалась: ${describe(result)}`,
                );
            case DAY_STORE_TOP_UP_VERDICT.trusted:
                return trusted();
            case DAY_STORE_TOP_UP_VERDICT.recheck: {
                // Попытку сделала соседка: верим, только если последняя удачна.
                const after = await this.attempts(input.kind, portalId, today);
                if (after.success === null) {
                    return notReady(
                        input,
                        topUpFailed,
                        'дочитки за сегодня ещё не было',
                    );
                }
                return throttledTopUpTrusted(after)
                    ? trusted()
                    : notReady(input, topUpFailed, LAST_FAILED_REASON);
            }
        }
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
        return readTopUpAttempts(this.syncs, portalId, today, kind);
    }
}

/** Исход дочитки словами: день (если есть), исход, сообщение. */
const describe = (result: DayStoreDayResult): string =>
    [result.day, result.outcome].filter(Boolean).join(' ') +
    (result.message ? ` (${result.message})` : '');
