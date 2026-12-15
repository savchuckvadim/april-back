import { Injectable, Logger } from '@nestjs/common';
import { QueueDispatcherService } from '@/modules/queue';
import {
    daysInRange,
    KPI_DAY_STORE_JOB_KIND,
    KPI_DAY_STORE_JOB_NAME,
    KPI_DAY_STORE_QUEUE,
    KPI_DAY_STORE_REREAD_JOB_OPTIONS,
    KPI_DAY_STORE_SYNC_REASON,
    kpiDayStoreRereadJobId,
    KpiCallFactRepository,
    KpiEventFactRepository,
    type KpiCallCounts,
    type KpiDayStoreRangeJob,
} from '@lib/kpi-day-store';
import { REPORT_DAY_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import {
    DAY_STORE_CHECK_DUE_HISTORY_DAYS,
    DAY_STORE_REPORT_LOG_TAG,
    DAY_STORE_REPORT_REREAD_MAX_DAYS,
} from '../constants/day-store.const';
import { portalToday } from '../lib/day-store-clock.util';
import type { StoredReportFacts } from '../lib/stored-report.util';
import { DayStoreModeReader } from '../services/day-store-mode.reader';
import {
    DAY_STORE_REPORT_KIND,
    DayStoreReadinessGate,
    type DayStoreReportKind,
} from './day-store-readiness.gate';

/** Что просит отчёт: портал, период (дни включительно), сотрудники. */
export interface DayStoreReportQuery {
    domain: string;
    from: string;
    to: string;
    /** id сотрудников Битрикса (пустые и мусор отбрасываются). */
    userIds: readonly (string | number | null | undefined)[];
    now?: Date;
}

/** Записи для отчёта: плюс коды действий «К исполнению» (нет колонок — null). */
export interface DayStoreEventsQuery extends DayStoreReportQuery {
    dueActionCodes: readonly string[] | null;
}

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
 * Любое исключение пути хранилища (дочитка, замок, Prisma) — тоже null с
 * причиной (warn): отчёт тогда считается из Битрикса, как раньше.
 * «Пересчитать» — джоба перечитки в очередь хранилища. Без bitrix-состояния.
 */
@Injectable()
export class DayStoreReportSource {
    private readonly logger = new Logger(DayStoreReportSource.name);

    constructor(
        private readonly modes: DayStoreModeReader,
        private readonly gate: DayStoreReadinessGate,
        private readonly facts: KpiEventFactRepository,
        private readonly calls: KpiCallFactRepository,
        private readonly dispatcher: QueueDispatcherService,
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
     * «Пересчитать» в режиме `on`: перечитка дней периода (до сегодня, не
     * длиннее 93 дней) джобой очереди хранилища — jobId по порталу,
     * периоду и источнику, дубли схлопываются. Сбой постановки — warn.
     */
    async requestReread(
        query: Pick<DayStoreReportQuery, 'domain' | 'from' | 'to' | 'now'>,
        kind: DayStoreReportKind,
    ): Promise<void> {
        const today = portalToday(query.domain, query.now ?? new Date());
        const to = query.to < today ? query.to : today;
        if (query.from > to) return;
        const head = `${DAY_STORE_REPORT_LOG_TAG} ${query.domain} ${kind} ${query.from}…${to}`;
        if (daysInRange(query.from, to) > DAY_STORE_REPORT_REREAD_MAX_DAYS) {
            this.logger.warn(
                `${head}: «Пересчитать» длиннее ${DAY_STORE_REPORT_REREAD_MAX_DAYS} дней — перечитка не поставлена`,
            );
            return;
        }
        const job: KpiDayStoreRangeJob = {
            kind: KPI_DAY_STORE_JOB_KIND.range,
            domain: query.domain,
            from: query.from,
            to,
            reason: KPI_DAY_STORE_SYNC_REASON.report,
            stamp: KPI_DAY_STORE_SYNC_REASON.report,
            chain: [],
            sources: [kind],
        };
        try {
            await this.dispatcher.dispatch<KpiDayStoreRangeJob>(
                KPI_DAY_STORE_QUEUE,
                KPI_DAY_STORE_JOB_NAME,
                job,
                kpiDayStoreRereadJobId(
                    query.domain,
                    { from: query.from, to },
                    kind,
                ),
                KPI_DAY_STORE_REREAD_JOB_OPTIONS,
            );
            this.logger.log(
                `${head}: перечитка поставлена в очередь хранилища`,
            );
        } catch (error) {
            this.logger.warn(
                `${head}: перечитка не поставлена — ${(error as Error).message}`,
            );
        }
    }

    /** Любое исключение пути хранилища — warn с причиной и null (из Битрикса). */
    private async safely<T>(
        query: DayStoreReportQuery,
        kind: DayStoreReportKind,
        work: () => Promise<T | null>,
    ): Promise<T | null> {
        try {
            return await work();
        } catch (error) {
            this.logger.warn(
                `${DAY_STORE_REPORT_LOG_TAG} ${query.domain} ${kind} ${query.from}…${query.to}: ` +
                    `считаем из Битрикса — сбой хранилища: ${(error as Error).message}`,
            );
            return null;
        }
    }

    private async ready(
        query: DayStoreReportQuery,
        kind: DayStoreReportKind,
        historyDays: number,
    ): Promise<bigint | null> {
        const result = await this.gate.prepare({
            domain: query.domain,
            kind,
            from: query.from,
            to: query.to,
            historyDays,
            now: query.now ?? new Date(),
        });
        if (result.ready) return result.portalId;
        this.logger.log(
            `${DAY_STORE_REPORT_LOG_TAG} ${query.domain} ${kind} ${query.from}…${query.to}: ` +
                `считаем из Битрикса — ${result.reason}`,
        );
        return null;
    }
}
