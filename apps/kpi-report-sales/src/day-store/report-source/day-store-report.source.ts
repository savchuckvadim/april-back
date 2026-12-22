import { Injectable, Logger } from '@nestjs/common';
import {
    KpiCallFactRepository,
    KpiEventFactRepository,
    type KpiCallCounts,
    type KpiCallHourInput,
} from '@lib/kpi-day-store';
import { REPORT_DAY_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import {
    DAY_STORE_GATE_ASKER,
    type DayStoreGateAsker,
} from '../constants/day-store-gate.const';
import {
    DAY_STORE_CHECK_DUE_HISTORY_DAYS,
    DAY_STORE_REPORT_LABEL,
    DAY_STORE_REPORT_LOG_TAG,
    type DayStoreReportLabel,
} from '../constants/day-store.const';
import type { StoredReportFacts } from '../lib/stored-report.util';
import { DayStoreModeReader } from '../services/day-store-mode.reader';
import {
    DAY_STORE_REPORT_KIND,
    DayStoreReadinessGate,
    type DayStoreReportKind,
} from './day-store-readiness.gate';
import {
    DayStoreRereadScheduler,
    type DayStoreRereadQuery,
} from './day-store-reread.scheduler';

/** Что просит отчёт: портал, период (дни включительно), сотрудники. */
export interface DayStoreReportQuery {
    domain: string;
    from: string;
    to: string;
    /** id сотрудников Битрикса (пустые и мусор отбрасываются). */
    userIds: readonly (string | number | null | undefined)[];
    now?: Date;
    /** Кто спрашивает — в строках журнала; не задано — вид источника. */
    label?: DayStoreReportLabel;
}

/** Записи для отчёта: плюс коды действий «К исполнению» (нет колонок — null). */
export interface DayStoreEventsQuery extends DayStoreReportQuery {
    dueActionCodes: readonly string[] | null;
}

/** Что просит дайджест: портал и один день — все сотрудники портала. */
export interface DayStoreDayQuery {
    domain: string;
    /** День YYYY-MM-DD. */
    day: string;
    now?: Date;
    label?: DayStoreReportLabel;
}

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
 * «Пересчитать» — перечитка цепочкой по месяцам в очереди хранилища (и
 * отметка «идёт перечитка»). Без bitrix-состояния.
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

    /** Записи периода (и «К исполнению» по дню плана) или null. */
    async eventFacts(
        query: DayStoreEventsQuery,
    ): Promise<StoredReportFacts | null> {
        const due = query.dueActionCodes;
        return this.safely(query, DAY_STORE_REPORT_KIND.events, async () => {
            const portalId = await this.ready(
                query,
                DAY_STORE_REPORT_KIND.events,
                due ? DAY_STORE_CHECK_DUE_HISTORY_DAYS : 0,
            );
            if (portalId === null) return null;
            const period = {
                portalId,
                from: query.from,
                to: query.to,
                responsibleIds: numericIds(query.userIds),
            };
            const [events, planned] = await Promise.all([
                this.facts.findByEventDays(period),
                due
                    ? this.facts.findByPlanDays(period, due)
                    : Promise.resolve([]),
            ]);
            return { events, planned };
        });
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

    private async ready(
        query: DayStoreReportQuery,
        kind: DayStoreReportKind,
        historyDays: number,
    ): Promise<bigint | null> {
        if (await this.rereads.inProgress(query, kind)) {
            this.logger.log(
                `${head(query, kind)}: считаем из Битрикса — ${REREADING_REASON}`,
            );
            return null;
        }
        const result = await this.gate.prepare({
            domain: query.domain,
            kind,
            from: query.from,
            to: query.to,
            historyDays,
            now: query.now ?? new Date(),
            asker: askerOf(query.label),
        });
        if (result.ready) return result.portalId;
        this.logger.log(
            `${head(query, kind)}: считаем из Битрикса — ${result.reason}`,
        );
        return null;
    }
}

/** Дайджест ждёт дочитку коротко, всё остальное — как отчёт. */
const askerOf = (label: DayStoreReportLabel | undefined): DayStoreGateAsker =>
    label === DAY_STORE_REPORT_LABEL.digest
        ? DAY_STORE_GATE_ASKER.digest
        : DAY_STORE_GATE_ASKER.report;

/** Начало строки журнала отчёта: тег, портал, кто спрашивает, период. */
const head = (query: DayStoreReportQuery, kind: DayStoreReportKind): string =>
    `${DAY_STORE_REPORT_LOG_TAG} ${query.domain} ${query.label ?? kind} ${query.from}…${query.to}`;
