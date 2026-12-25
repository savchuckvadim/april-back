import { Injectable } from '@nestjs/common';
import {
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    shiftIsoDay,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_GATE_RELEASED_RETRIES,
    DAY_STORE_GATE_REPORT_WAIT_MS,
    DAY_STORE_GATE_RETRY_PAUSE_MS,
    DAY_STORE_GATE_WAIT,
    gateWaitExpiredReason,
    type DayStoreGateWait,
} from '../constants/day-store-gate.const';
import {
    DAY_STORE_BUSY_REASON,
    DAY_STORE_LOCK_SHORT_KINDS,
    DAY_STORE_LOCK_REREAD_KINDS,
    DAY_STORE_REPORT_CLOSED_TOP_UP_MAX_WAIT_MS,
    DAY_STORE_REPORT_TOP_UP_WAIT_MS,
} from '../constants/day-store.const';
import { portalToday } from '../lib/day-store-clock.util';
import { describeLockHolder } from '../lib/day-store-lock-value.util';
import { unreadyDays } from '../lib/day-store-readiness.util';
import type { DayStoreDayResult } from '../lib/day-store-sync.types';
import {
    DAY_STORE_TOP_UP_KIND,
    DAY_STORE_TOP_UP_SOURCES,
    DAY_STORE_TOP_UP_VERDICT,
    readTopUpAttempts,
    throttledTopUpTrusted,
    topUpVerdict,
} from '../lib/day-store-top-up-trust.util';
import { DayStoreLockService } from '../services/day-store-lock.service';
import { DayStoreTopUpRegistry } from '../services/day-store-top-up-registry.service';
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
    /** Сколько дней ДО начала периода тоже должны быть готовы («К исполнению»). */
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
}

export type {
    DayStoreGateProvisional,
    DayStoreGateResult,
    DayStoreGateSettled,
} from './day-store-gate-early';

const LAST_FAILED_REASON = 'последняя дочитка за сегодня неудачна' as const;

const notReady = (reason: string): DayStoreGateSettled => ({
    ready: false,
    reason,
});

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
        const sources = DAY_STORE_TOP_UP_SOURCES[kind];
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
        if (needsTopUp) return this.topUp(input, portalId, today);
        return { ready: true, portalId };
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
        const verdict = (failure: string | null): DayStoreGateSettled =>
            failure ? notReady(failure) : { ready: true, portalId };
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
                return notReady(LAST_FAILED_REASON);
            case DAY_STORE_TOP_UP_PLAN.wait:
                break;
        }
        const settled = this.settle(input, portalId, today).then(verdict);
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

    /** Ждёт дочитку и решает, верить ли ей: null — верим, иначе причина. */
    private async settle(
        input: DayStoreGateInput,
        portalId: bigint,
        today: string,
    ): Promise<string | null> {
        const waitMs = reportWaitMs(input, today);
        const result = await this.awaitTopUp(input, waitMs);
        if (result === null) return gateWaitExpiredReason(waitMs);
        // Общее правило доверия с записью в Google-таблицу.
        switch (topUpVerdict(result.outcome)) {
            case DAY_STORE_TOP_UP_VERDICT.busy:
                return result.message ?? DAY_STORE_BUSY_REASON;
            case DAY_STORE_TOP_UP_VERDICT.failed:
                return `дочитка не удалась: ${describe(result)}`;
            case DAY_STORE_TOP_UP_VERDICT.trusted:
                return null;
            case DAY_STORE_TOP_UP_VERDICT.recheck: {
                // Попытку сделала соседка: верим, только если последняя удачна.
                const after = await this.attempts(input.kind, portalId, today);
                if (after.success === null) {
                    return 'дочитки за сегодня ещё не было';
                }
                return throttledTopUpTrusted(after) ? null : LAST_FAILED_REASON;
            }
        }
    }

    /**
     * Ждёт дочитку (свою или идущую) не дольше `waitMs`; не успела — null.
     * `long`: замок держит соседняя КОРОТКАЯ дочитка (Google-таблица, сверка,
     * расписание) или уже никто (соседка отпустила замок, пока мы смотрели) —
     * это не отказ, а повод ждать дальше в пределах того же срока (потом
     * ворота перепроверят попытки); держит долгая работа — исход «занято»
     * остаётся («идёт загрузка»). `short` — одно ожидание.
     */
    private async awaitTopUp(
        input: DayStoreGateInput,
        waitMs: number,
    ): Promise<DayStoreDayResult | null> {
        const flights = this.registry.of(input.kind);
        const deadline = Date.now() + waitMs;
        let result = await flights.within(input.domain, waitMs);
        let releasedRetries = 0;
        while (
            result !== null &&
            input.wait === DAY_STORE_GATE_WAIT.long &&
            topUpVerdict(result.outcome) === DAY_STORE_TOP_UP_VERDICT.busy
        ) {
            const holder = await this.locks.holder(input.domain);
            if (holder && !DAY_STORE_LOCK_SHORT_KINDS.includes(holder.kind)) {
                break;
            }
            // Замок уже свободен — соседка отпустила его до проверки: повтор,
            // но не бесконечный (замок не должен «мигать» все 180 с).
            if (
                !holder &&
                ++releasedRetries > DAY_STORE_GATE_RELEASED_RETRIES
            ) {
                break;
            }
            const left = deadline - Date.now() - DAY_STORE_GATE_RETRY_PAUSE_MS;
            if (left <= 0) return null;
            await pause(DAY_STORE_GATE_RETRY_PAUSE_MS);
            result = await flights.within(input.domain, left);
        }
        return result;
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

/**
 * Сколько ждать дочитку: `long` — 180 с для любого периода; `short` — как
 * раньше: открытый день 20 с, закрытый 90 с.
 */
const reportWaitMs = (input: DayStoreGateInput, today: string): number => {
    if (input.wait === DAY_STORE_GATE_WAIT.long) {
        return DAY_STORE_GATE_REPORT_WAIT_MS;
    }
    return input.to < today
        ? DAY_STORE_REPORT_CLOSED_TOP_UP_MAX_WAIT_MS
        : DAY_STORE_REPORT_TOP_UP_WAIT_MS;
};

/** Короткая пауза между повторами ожидания (замок не опрашиваем вхолостую). */
const pause = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/** Исход дочитки словами: день (если есть), исход, сообщение. */
const describe = (result: DayStoreDayResult): string =>
    [result.day, result.outcome].filter(Boolean).join(' ') +
    (result.message ? ` (${result.message})` : '');
