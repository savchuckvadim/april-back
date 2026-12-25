import { bitrixLocalDateTime } from '../../day-store/lib/day-store-clock.util';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import type { KpiReportPendingColumn } from '../constants/report-progressive.const';
import { KPI_REPORT_LOG_TAG } from '../constants/report-queue.const';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';

/** Первые цифры задачи: через сколько ушли и насколько предварительные. */
interface KpiReportFirstNumbers {
    ms: number;
    dataAsOf: string | null;
    pending: readonly KpiReportPendingColumn[];
}

/**
 * ЧЧ:ММ момента в местном времени портала — как в подписи на экране
 * (`DD.MM.YYYY HH:mm:ss` → `HH:mm`).
 */
const portalClock = (domain: string, iso: string): string =>
    bitrixLocalDateTime(domain, new Date(iso)).slice(-8, -3);

/**
 * Строка журнала одной задачи KPI-отчёта (план первой загрузки, задача 7):
 * `[report] <домен> <с>…<по>: первые цифры за N мс (хранилище на ЧЧ:ММ |
 * свежие), итог за M мс`. Первые цифры — первый промежуточный ответ, у
 * задачи без промежуточных — сам итог; колонки, которых в них ещё не было,
 * — «, без <код>». Время — от начала задачи в воркере. Не Injectable:
 * живёт одну задачу.
 */
export class KpiReportJobTimings {
    private first: KpiReportFirstNumbers | null = null;

    constructor(
        private readonly domain: string,
        private readonly period: NormalizedReportPeriod,
        private readonly startedAt: number = Date.now(),
    ) {}

    /** Промежуточный ответ ушёл: запоминается только первый. */
    partial(partial: KpiReportPartialResult, now: number = Date.now()): void {
        this.first ??= {
            ms: now - this.startedAt,
            dataAsOf: partial.dataAsOf,
            pending: partial.pending,
        };
    }

    /** Строка журнала на итоге. */
    line(now: number = Date.now()): string {
        const total = now - this.startedAt;
        const first = this.first ?? { ms: total, dataAsOf: null, pending: [] };
        const { fromIso, toIsoInclusive } = this.period;
        return (
            `${KPI_REPORT_LOG_TAG} ${this.domain} ${fromIso}…${toIsoInclusive}: ` +
            `первые цифры за ${first.ms} мс (${this.freshness(first)}), ` +
            `итог за ${total} мс`
        );
    }

    private freshness(first: KpiReportFirstNumbers): string {
        const asOf =
            first.dataAsOf === null
                ? 'свежие'
                : `хранилище на ${portalClock(this.domain, first.dataAsOf)}`;
        return first.pending.length
            ? `${asOf}, без ${first.pending.join(', ')}`
            : asOf;
    }
}
