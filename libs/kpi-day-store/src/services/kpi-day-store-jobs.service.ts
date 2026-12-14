/**
 * Постановка загрузки дней из админки: история (`backfill`) и перечитка
 * (`resync`). Загрузка здесь не живёт — джоба уходит в очередь хранилища
 * (`QueueNames.KPI_DAY_STORE`), грузит воркер kpi-report-sales (библиотека
 * приложение импортировать не может). Диапазон режется по календарным
 * месяцам и идёт ЦЕПОЧКОЙ от СВЕЖЕГО месяца к старому (последние месяцы
 * нужны отчёту и «К исполнению» первыми): в очередь встаёт самый свежий
 * месяц, следующий (более старый) ставит воркер после предыдущего (одна
 * джоба на все месяцы упёрлась бы в timeout). Повторный клик новую не ставит: маркер в Redis (SET NX на
 * портал, 60 с — две цепочки не ставятся и при одновременных кликах) и
 * проверка ждущих и активных джоб портала в очереди.
 */
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { QueueDispatcherService } from '@lib/queue';
import { KPI_DAY_STORE_JOBS_MAX_MONTHS } from '../constants/kpi-day-store.const';
import {
    KPI_DAY_STORE_JOB_KIND,
    KPI_DAY_STORE_JOB_NAME,
    KPI_DAY_STORE_JOB_OPTIONS,
    KPI_DAY_STORE_QUEUE,
    KPI_DAY_STORE_SYNC_REASON,
    kpiDayStoreRangeJobId,
    type KpiDayStoreRangeJob,
    type KpiDayStoreSyncReason,
} from '../constants/kpi-day-store-jobs.const';
import { assertDayRange } from '../lib/kpi-day-range.util';
import { splitIsoRangeByMonths } from '../lib/kpi-day.util';
import {
    KPI_DAY_STORE_JOBS_STATUS,
    type KpiDayStoreJobsResult,
} from '../types/kpi-day-store-admin.type';
import { KpiDayStorePortalResolver } from './kpi-day-store-portal.resolver';

/** Маркер «загрузка портала уже ставится» в Redis. */
const ENQUEUE_MARKER_PREFIX = 'kpi-day-store:enqueue-marker';
const ENQUEUE_MARKER_TTL_SECONDS = 60;

/** Состояния джоб Bull, при которых загрузка портала считается идущей. */
const BUSY_JOB_STATES = ['waiting', 'active', 'delayed'] as const;

/** Что ставить: портал, период, обход защиты от пустой выгрузки. */
export interface KpiDayStoreJobsInput {
    domain: string;
    from: string;
    to: string;
    force?: boolean;
}

/** Данные джобы очереди хранилища, нужные для проверки «уже идёт». */
interface BusyJobData {
    kind?: unknown;
    domain?: unknown;
}

@Injectable()
export class KpiDayStoreJobsService {
    private readonly logger = new Logger(KpiDayStoreJobsService.name);

    constructor(
        private readonly dispatcher: QueueDispatcherService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly redis: RedisService,
    ) {}

    /** Загрузка истории: закрытые загруженные дни воркер пропускает. */
    async backfill(
        input: KpiDayStoreJobsInput,
        now: Date = new Date(),
    ): Promise<KpiDayStoreJobsResult> {
        return this.dispatchChain(
            KPI_DAY_STORE_SYNC_REASON.backfill,
            { ...input, force: false },
            now,
        );
    }

    /** Перечитать дни периода: каждый день заново. */
    async resync(
        input: KpiDayStoreJobsInput,
        now: Date = new Date(),
    ): Promise<KpiDayStoreJobsResult> {
        return this.dispatchChain(KPI_DAY_STORE_SYNC_REASON.resync, input, now);
    }

    private async dispatchChain(
        reason: KpiDayStoreSyncReason,
        input: KpiDayStoreJobsInput,
        now: Date,
    ): Promise<KpiDayStoreJobsResult> {
        const { domain, from, to } = input;
        await this.portals.requirePortalId(domain);
        assertDayRange(from, to, { months: KPI_DAY_STORE_JOBS_MAX_MONTHS });
        if (
            !(await this.takeMarker(domain)) ||
            (await this.hasBusyJob(domain))
        ) {
            return {
                domain,
                from,
                to,
                status: KPI_DAY_STORE_JOBS_STATUS.alreadyRunning,
                message:
                    'У портала уже идёт или ждёт загрузка хранилища — новая ' +
                    'не поставлена. Дождитесь окончания и посмотрите состояние дней.',
                months: [],
                jobId: null,
            };
        }
        // От свежего месяца к старому.
        const months = splitIsoRangeByMonths(from, to).reverse();
        const [first, ...chain] = months;
        const job: KpiDayStoreRangeJob = {
            kind: KPI_DAY_STORE_JOB_KIND.range,
            domain,
            ...first,
            reason,
            ...(input.force ? { force: true } : {}),
            stamp: String(now.getTime()),
            chain,
        };
        const jobId = kpiDayStoreRangeJobId(job);
        await this.dispatcher.dispatch<KpiDayStoreRangeJob>(
            KPI_DAY_STORE_QUEUE,
            KPI_DAY_STORE_JOB_NAME,
            job,
            jobId,
            KPI_DAY_STORE_JOB_OPTIONS,
        );
        this.logger.log(
            `[${domain}] хранилище KPI: ${reason} ${from}…${to} — месяцев ${months.length}, цепочкой с ${jobId}`,
        );
        return {
            domain,
            from,
            to,
            status: KPI_DAY_STORE_JOBS_STATUS.queued,
            message:
                `Поставлено месяцев: ${months.length}. Первый уже в очереди, ` +
                'следующий воркер ставит после предыдущего.',
            months,
            jobId,
        };
    }

    /** Маркер постановки на портал (SET NX EX); уже стоит — false. */
    private async takeMarker(domain: string): Promise<boolean> {
        const result = await this.redis
            .getClient()
            .set(
                `${ENQUEUE_MARKER_PREFIX}:${domain}`,
                '1',
                'EX',
                ENQUEUE_MARKER_TTL_SECONDS,
                'NX',
            );
        return result !== null;
    }

    /** Есть ли у портала ждущая или активная загрузка диапазона. */
    private async hasBusyJob(domain: string): Promise<boolean> {
        const queue = this.dispatcher.getQueue(KPI_DAY_STORE_QUEUE);
        const jobs = await queue.getJobs([...BUSY_JOB_STATES]);
        return jobs.some(job => {
            const data = (job?.data ?? {}) as BusyJobData;
            return (
                data.kind === KPI_DAY_STORE_JOB_KIND.range &&
                data.domain === domain
            );
        });
    }
}
