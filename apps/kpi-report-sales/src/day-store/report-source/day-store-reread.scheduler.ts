import { Injectable, Logger } from '@nestjs/common';
import { QueueDispatcherService } from '@/modules/queue';
import {
    daysInRange,
    KPI_DAY_STORE_JOB_KIND,
    KPI_DAY_STORE_JOB_NAME,
    KPI_DAY_STORE_QUEUE,
    KPI_DAY_STORE_REREAD_JOB_OPTIONS,
    KPI_DAY_STORE_SYNC_REASON,
    kpiDayStoreRangeJobId,
    splitIsoRangeByMonths,
    type IsoDayRange,
    type KpiDayStoreRangeJob,
    type KpiDayStoreRangeSource,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_REPORT_LOG_TAG,
    DAY_STORE_REPORT_REREAD_MAX_DAYS,
} from '../constants/day-store.const';
import { portalToday } from '../lib/day-store-clock.util';
import {
    DayStoreRereadMarkService,
    type DayStoreRereadMarkAt,
} from '../services/day-store-reread-mark.service';

/** Что перечитать по «Пересчитать»: портал и период отчёта (дни включительно). */
export interface DayStoreRereadQuery {
    domain: string;
    from: string;
    to: string;
    now?: Date;
}

/** Период перечитки — до сегодняшнего дня портала; целиком в будущем — null. */
export function rereadPeriodOf(query: DayStoreRereadQuery): IsoDayRange | null {
    const today = portalToday(query.domain, query.now ?? new Date());
    const to = query.to < today ? query.to : today;
    return query.from > to ? null : { from: query.from, to };
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * «Пересчитать» отчёта в режиме `on`: перечитка дней периода (до сегодня,
 * не длиннее 93 дней) цепочкой по месяцам в очереди хранилища — от
 * свежего месяца к старому, как история: одна джоба не превышает таймаут
 * 30 минут. Отметка «идёт перечитка» (портал, период, источник): вторая
 * перечитка того же периода не ставится, эфир за период из хранилища не
 * берётся; снимает её последний месяц цепочки. Сбой постановки — warn,
 * отметка снимается. Без bitrix-состояния.
 */
@Injectable()
export class DayStoreRereadScheduler {
    private readonly logger = new Logger(DayStoreRereadScheduler.name);

    constructor(
        private readonly dispatcher: QueueDispatcherService,
        private readonly marks: DayStoreRereadMarkService,
    ) {}

    async request(
        query: DayStoreRereadQuery,
        source: KpiDayStoreRangeSource,
    ): Promise<void> {
        const period = rereadPeriodOf(query);
        if (!period) return;
        const head = `${DAY_STORE_REPORT_LOG_TAG} ${query.domain} ${source} ${period.from}…${period.to}`;
        if (
            daysInRange(period.from, period.to) >
            DAY_STORE_REPORT_REREAD_MAX_DAYS
        ) {
            this.logger.warn(
                `${head}: «Пересчитать» длиннее ${DAY_STORE_REPORT_REREAD_MAX_DAYS} дней — перечитка не поставлена`,
            );
            return;
        }
        const at = { domain: query.domain, period, source };
        // Метка цепочки — она же значение отметки (снять можно только свою).
        const stamp = String((query.now ?? new Date()).getTime());
        try {
            if (!(await this.marks.take(at, stamp))) {
                this.logger.log(
                    `${head}: перечитка этого периода уже идёт — вторая не ставится`,
                );
                return;
            }
            const months = await this.dispatchChain(at, stamp);
            this.logger.log(
                `${head}: перечитка поставлена в очередь хранилища, месяцев ${months}`,
            );
        } catch (error) {
            await this.marks.release(at, stamp).catch(() => undefined);
            this.logger.warn(
                `${head}: перечитка не поставлена — ${messageOf(error)}`,
            );
        }
    }

    /** Идёт ли перечитка периода; отметка не прочитана — считаем, что идёт. */
    async inProgress(
        query: DayStoreRereadQuery,
        source: KpiDayStoreRangeSource,
    ): Promise<boolean> {
        const period = rereadPeriodOf(query);
        if (!period) return false;
        try {
            return await this.marks.isTaken({
                domain: query.domain,
                period,
                source,
            });
        } catch (error) {
            this.logger.warn(
                `${DAY_STORE_REPORT_LOG_TAG} ${query.domain} ${source}: отметка перечитки не прочитана — ${messageOf(error)}`,
            );
            return true;
        }
    }

    /** Первый (свежий) месяц — в очередь, остальные — цепочкой за ним. */
    private async dispatchChain(
        { domain, period, source }: DayStoreRereadMarkAt,
        stamp: string,
    ): Promise<number> {
        const [first, ...chain] = splitIsoRangeByMonths(
            period.from,
            period.to,
        ).reverse();
        const job: KpiDayStoreRangeJob = {
            kind: KPI_DAY_STORE_JOB_KIND.range,
            domain,
            ...first,
            reason: KPI_DAY_STORE_SYNC_REASON.report,
            stamp,
            chain,
            sources: [source],
            period,
        };
        await this.dispatcher.dispatch<KpiDayStoreRangeJob>(
            KPI_DAY_STORE_QUEUE,
            KPI_DAY_STORE_JOB_NAME,
            job,
            kpiDayStoreRangeJobId(job),
            KPI_DAY_STORE_REREAD_JOB_OPTIONS,
        );
        return chain.length + 1;
    }
}
