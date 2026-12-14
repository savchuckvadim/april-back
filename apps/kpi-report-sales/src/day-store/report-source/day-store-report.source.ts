import { Injectable, Logger } from '@nestjs/common';
import {
    KpiCallFactRepository,
    KpiEventFactRepository,
    type KpiCallCounts,
} from '@lib/kpi-day-store';
import { REPORT_DAY_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import {
    DAY_STORE_CHECK_DUE_HISTORY_DAYS,
    DAY_STORE_REPORT_LOG_TAG,
} from '../constants/day-store.const';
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
    /** «Пересчитать»: перечитать дни периода перед счётом. */
    forceRefresh?: boolean;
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
 * (`DayStoreReadinessGate`); иначе — null и строка в журнал «почему» —
 * отчёт считается из Битрикса, как раньше. Без bitrix-состояния.
 */
@Injectable()
export class DayStoreReportSource {
    private readonly logger = new Logger(DayStoreReportSource.name);

    constructor(
        private readonly modes: DayStoreModeReader,
        private readonly gate: DayStoreReadinessGate,
        private readonly facts: KpiEventFactRepository,
        private readonly calls: KpiCallFactRepository,
    ) {}

    /** Отчёт портала читает из хранилища (режим `on`). */
    async isOn(domain: string): Promise<boolean> {
        return (await this.modes.mode(domain)) === REPORT_DAY_STORE_MODE.on;
    }

    /** Записи периода (и «К исполнению» по дню плана) или null. */
    async eventFacts(
        query: DayStoreEventsQuery,
    ): Promise<StoredReportFacts | null> {
        const due = query.dueActionCodes;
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
            due ? this.facts.findByPlanDays(period, due) : Promise.resolve([]),
        ]);
        return { events, planned };
    }

    /** Суммы телефонии периода по сотрудникам или null. */
    async callCounts(
        query: DayStoreReportQuery,
    ): Promise<Map<number, KpiCallCounts> | null> {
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
            forceRefresh: query.forceRefresh === true,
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
