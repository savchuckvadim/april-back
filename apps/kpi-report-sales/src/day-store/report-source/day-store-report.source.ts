import { Injectable, Logger } from '@nestjs/common';
import {
    KpiCallFactRepository,
    KpiEventFactRepository,
    type KpiCallCounts,
    type KpiCallHourInput,
} from '@lib/kpi-day-store';
import { REPORT_DAY_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import { DAY_STORE_GATE_WAIT } from '../constants/day-store-gate.const';
import {
    DAY_STORE_CHECK_DUE_HISTORY_DAYS,
    DAY_STORE_REPORT_LOG_TAG,
} from '../constants/day-store.const';
import { describeUnreadyDays } from '../lib/day-store-readiness.util';
import type { StoredReportFacts } from '../lib/stored-report.util';
import { DayStoreModeReader } from '../services/day-store-mode.reader';
import {
    DAY_STORE_REPORT_KIND,
    DayStoreReadinessGate,
    type DayStoreGateResult,
    type DayStoreReportKind,
} from './day-store-readiness.gate';
import type {
    DayStoreDayQuery,
    DayStoreEventsQuery,
    DayStoreReportQuery,
} from './day-store-report-query.type';
import {
    DayStoreRereadScheduler,
    type DayStoreRereadQuery,
} from './day-store-reread.scheduler';

export type {
    DayStoreDayQuery,
    DayStoreEventsQuery,
    DayStoreProvisionalFacts,
    DayStoreReportQuery,
} from './day-store-report-query.type';

/** Причина отчёта из Битрикса: перечитка периода по «Пересчитать» ещё идёт. */
const REREADING_REASON = 'идёт перечитка по «Пересчитать»' as const;

/** Числовые id сотрудников без мусора. */
const numericIds = (
    ids: readonly (string | number | null | undefined)[],
): number[] =>
    ids
        .map(id => Number(String(id ?? '').trim()))
        .filter(id => Number.isInteger(id) && id > 0);

/**
 * Источник чисел отчёта из хранилища (режим портала `on`). Отдаёт строки
 * записей и суммы телефонии, только когда хранилищу можно верить
 * (`DayStoreReadinessGate`); иначе — null и строка в журнал «почему».
 * Посчитано из хранилища — строка «из хранилища за N мс» с тем же тегом.
 * Перечитка периода по «Пересчитать» ещё идёт (отметка) — хранилищу не
 * верят: в нём ещё старые числа (записи и звонки, как у эфира).
 * Любое исключение пути хранилища (дочитка, замок, Prisma) — тоже null с
 * причиной (warn): отчёт тогда считается из Битрикса, как раньше.
 * Период готов, а 90 дней до него нет — записи отдаются с `planned: null`:
 * из Битрикса считается только «К исполнению».
 * «Пересчитать» — перечитка цепочкой по месяцам в очереди хранилища (и
 * отметка «идёт перечитка»). Отчёт по частям (1б плана первой загрузки) —
 * ранний ответ ворот: записи на момент последней удачной дочитки уходят
 * слушателю запроса, итог ждёт дочитку (досылка — в памяти процесса,
 * `earlyGateAnswer`). Без bitrix-состояния.
 */
@Injectable()
export class DayStoreReportSource {
    private readonly logger = new Logger(DayStoreReportSource.name);

    constructor(
        private readonly modes: DayStoreModeReader,
        private readonly gate: DayStoreReadinessGate,
        private readonly facts: KpiEventFactRepository,
        private readonly calls: KpiCallFactRepository,
        private readonly rereads: DayStoreRereadScheduler,
    ) {}

    /** Отчёт портала читает из хранилища (режим `on`); сбой чтения — нет. */
    async isOn(domain: string): Promise<boolean> {
        try {
            return (await this.modes.mode(domain)) === REPORT_DAY_STORE_MODE.on;
        } catch (error) {
            this.logger.warn(
                `${DAY_STORE_REPORT_LOG_TAG} ${domain}: режим хранилища не прочитан — из Битрикса: ${(error as Error).message}`,
            );
            return false;
        }
    }

    /**
     * Записи периода (и «К исполнению» по дню плана; история до периода не
     * готова — `planned: null`) или null. Отчёт по частям (`onProvisional`):
     * ранний ответ ворот — сначала записи на его момент, затем, после
     * дочитки, — те же записи заново из базы.
     */
    async eventFacts(
        query: DayStoreEventsQuery,
    ): Promise<StoredReportFacts | null> {
        const kind = DAY_STORE_REPORT_KIND.events;
        // Ранний ответ — только отчёту по частям из очереди (HTTP ждёт итог).
        const early =
            query.onProvisional !== undefined &&
            query.topUpWait === DAY_STORE_GATE_WAIT.long;
        return this.safely(query, kind, async () => {
            const ready = await this.open(
                query,
                kind,
                query.dueActionCodes ? DAY_STORE_CHECK_DUE_HISTORY_DAYS : 0,
                early,
            );
            if (ready === null) return null;
            const { portalId, provisional, unreadyHistory = [] } = ready;
            const read = (): Promise<StoredReportFacts> =>
                this.readEvents(query, portalId, unreadyHistory.length === 0);
            if (provisional) {
                await this.sendProvisional(query, read, provisional.asOf);
                const settled = await provisional.settled;
                if (!settled.ready) {
                    this.notTrusted(query, kind, settled.reason);
                    return null;
                }
            }
            if (unreadyHistory.length) {
                this.logger.log(
                    `${head(query, kind)}: события из хранилища, «К исполнению» из Битрикса — нет готовых дней до периода: ${describeUnreadyDays(unreadyHistory)}`,
                );
            }
            return read();
        });
    }

    /**
     * Ранний ответ: записи на момент последней удачной дочитки — слушателю.
     * Сбой здесь только в журнал: итог всё равно ждёт дочитку.
     */
    private async sendProvisional(
        query: DayStoreEventsQuery,
        read: () => Promise<StoredReportFacts>,
        asOf: Date,
    ): Promise<void> {
        if (!query.onProvisional) return;
        try {
            await query.onProvisional(await read(), asOf);
            this.logger.log(
                `${head(query, DAY_STORE_REPORT_KIND.events)}: предварительно из хранилища на ${asOf.toISOString()} — ждём дочитку`,
            );
        } catch (error) {
            this.logger.warn(
                `${head(query, DAY_STORE_REPORT_KIND.events)}: предварительные цифры не отданы — ${(error as Error).message}`,
            );
        }
    }

    /**
     * Строки хранилища периода: по дню события и «К исполнению» по дню плана
     * (просили, а история не готова — null: неполное не читаем).
     */
    private async readEvents(
        query: DayStoreEventsQuery,
        portalId: bigint,
        historyReady: boolean,
    ): Promise<StoredReportFacts> {
        const due = historyReady ? query.dueActionCodes : null;
        const period = {
            portalId,
            from: query.from,
            to: query.to,
            responsibleIds: numericIds(query.userIds),
        };
        const [events, planned] = await Promise.all([
            this.facts.findByEventDays(period),
            due ? this.facts.findByPlanDays(period, due) : Promise.resolve([]),
        ]);
        return { events, planned: historyReady ? planned : null };
    }

    /** Суммы телефонии (бакеты и эфир) периода по сотрудникам или null. */
    async callCounts(
        query: DayStoreReportQuery,
    ): Promise<Map<number, KpiCallCounts> | null> {
        return this.safely(query, DAY_STORE_REPORT_KIND.calls, async () => {
            const portalId = await this.ready(
                query,
                DAY_STORE_REPORT_KIND.calls,
                0,
            );
            if (portalId === null) return null;
            return this.calls.sumByUsers({
                portalId,
                from: query.from,
                to: query.to,
                userIds: numericIds(query.userIds),
            });
        });
    }

    /**
     * Часы телефонии дня по всем сотрудникам портала (дайджест дня) или
     * null — те же ворота, дочитка и строки журнала, что у сумм телефонии
     * отчёта (период — один день).
     */
    async callHoursOfDay(
        query: DayStoreDayQuery,
    ): Promise<KpiCallHourInput[] | null> {
        const period: DayStoreReportQuery = {
            domain: query.domain,
            from: query.day,
            to: query.day,
            userIds: [],
            now: query.now,
            label: query.label,
        };
        return this.safely(period, DAY_STORE_REPORT_KIND.calls, async () => {
            const portalId = await this.ready(
                period,
                DAY_STORE_REPORT_KIND.calls,
                0,
            );
            if (portalId === null) return null;
            return this.calls.findDayHours(portalId, query.day);
        });
    }

    /**
     * «Пересчитать» в режиме `on`: перечитка дней периода цепочкой по
     * месяцам в очереди хранилища (`DayStoreRereadScheduler`).
     */
    requestReread(
        query: DayStoreRereadQuery,
        kind: DayStoreReportKind,
    ): Promise<void> {
        return this.rereads.request(query, kind);
    }

    /** Перечитка периода по «Пересчитать» ещё идёт — хранилищу не верим. */
    rereading(
        query: DayStoreRereadQuery,
        kind: DayStoreReportKind,
    ): Promise<boolean> {
        return this.rereads.inProgress(query, kind);
    }

    /**
     * Любое исключение пути хранилища — warn с причиной и null (из
     * Битрикса). Посчитано из хранилища — одна строка info со временем
     * (доля «из хранилища» видна рядом со строками «считаем из Битрикса»).
     */
    private async safely<T>(
        query: DayStoreReportQuery,
        kind: DayStoreReportKind,
        work: () => Promise<T | null>,
    ): Promise<T | null> {
        const startedAt = Date.now();
        try {
            const result = await work();
            if (result !== null) {
                this.logger.log(
                    `${head(query, kind)}: из хранилища за ${Date.now() - startedAt} мс`,
                );
            }
            return result;
        } catch (error) {
            this.logger.warn(
                `${head(query, kind)}: считаем из Битрикса — сбой хранилища: ${(error as Error).message}`,
            );
            return null;
        }
    }

    /** Ворота без раннего ответа: id портала или null. */
    private async ready(
        query: DayStoreReportQuery,
        kind: DayStoreReportKind,
        historyDays: number,
    ): Promise<bigint | null> {
        return (await this.open(query, kind, historyDays))?.portalId ?? null;
    }

    /**
     * Ворота: «верим» (с `early` — может быть ранним ответом) или null с
     * причиной в журнал.
     */
    private async open(
        query: DayStoreReportQuery,
        kind: DayStoreReportKind,
        historyDays: number,
        early = false,
    ): Promise<DayStoreGateReady | null> {
        if (await this.rereads.inProgress(query, kind)) {
            this.notTrusted(query, kind, REREADING_REASON);
            return null;
        }
        const result = await this.gate.prepare({
            domain: query.domain,
            kind,
            from: query.from,
            to: query.to,
            historyDays,
            now: query.now ?? new Date(),
            wait: query.topUpWait ?? DAY_STORE_GATE_WAIT.short,
            ...(early ? { early } : {}),
        });
        if (result.ready) return result;
        this.notTrusted(query, kind, result.reason);
        return null;
    }

    private notTrusted(
        query: DayStoreReportQuery,
        kind: DayStoreReportKind,
        reason: string,
    ): void {
        this.logger.log(
            `${head(query, kind)}: считаем из Битрикса — ${reason}`,
        );
    }
}

/** Ответ ворот «верим» (может быть ранним). */
type DayStoreGateReady = Extract<DayStoreGateResult, { ready: true }>;

/** Начало строки журнала отчёта: тег, портал, кто спрашивает, период. */
const head = (query: DayStoreReportQuery, kind: DayStoreReportKind): string =>
    `${DAY_STORE_REPORT_LOG_TAG} ${query.domain} ${query.label ?? kind} ${query.from}…${query.to}`;
