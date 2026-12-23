/**
 * Постановка проходов хранилища задач в свою очередь
 * (`QueueNames.KPI_TASK_STORE`): кнопка админки (`reload`) и расписание
 * kpi-report-sales (`enqueue`). Загрузка здесь не живёт — проходы
 * выполняет воркер kpi-report-sales (библиотека приложение импортировать
 * не может). Повторный клик в админке новую перечитку не ставит: маркер в
 * Redis (SET NX на портал, 60 с) и проверка ждущих и идущих перечиток
 * портала в очереди. Расписание дублей не даёт: ночь — jobId по местной
 * дате (`enqueueOnce`), день — проверка ждущих и идущих проходов портала
 * (`hasPendingJob`); повтор после занятой полосы — отложенной джобой.
 */
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import { QueueDispatcherService } from '@lib/queue';
import { KPI_TASK_STORE_LOG_TAG } from '../constants/kpi-task-store.const';
import {
    KPI_TASK_STORE_JOB_KIND,
    KPI_TASK_STORE_JOB_KINDS,
    KPI_TASK_STORE_JOB_NAME,
    KPI_TASK_STORE_JOB_OPTIONS,
    KPI_TASK_STORE_QUEUE,
    KPI_TASK_STORE_RELOAD_KIND,
    KPI_TASK_STORE_RELOAD_SCOPE,
    KPI_TASK_STORE_TRIGGER,
    kpiTaskStoreJobId,
    type KpiTaskStoreJob,
    type KpiTaskStoreJobKind,
    type KpiTaskStoreReloadScope,
} from '../constants/kpi-task-store-jobs.const';
import {
    KPI_TASK_STORE_RELOAD_STATUS,
    type KpiTaskStoreReloadResult,
} from '../types/kpi-task-store-admin.type';

/** Маркер «перечитка портала уже ставится» в Redis. */
const ENQUEUE_MARKER_PREFIX = 'kpi-task-store:enqueue-marker';
const ENQUEUE_MARKER_TTL_SECONDS = 60;

/** Состояния джоб Bull, при которых перечитка портала считается идущей. */
const BUSY_JOB_STATES = ['waiting', 'active', 'delayed'] as const;

/** Проходы, которые занимают портал надолго: вторую такую не ставим. */
const RELOAD_KINDS: readonly KpiTaskStoreJobKind[] = [
    KPI_TASK_STORE_JOB_KIND.fullReload,
    KPI_TASK_STORE_JOB_KIND.openReload,
];

const QUEUED_MESSAGE: Record<KpiTaskStoreReloadScope, string> = {
    [KPI_TASK_STORE_RELOAD_SCOPE.full]:
        'Полная перечитка задач группы обзвона поставлена в очередь. На ' +
        'большом портале это сотни запросов к Битриксу подряд — лучше в ' +
        'тихое время. Итог — в состоянии хранилища задач.',
    [KPI_TASK_STORE_RELOAD_SCOPE.open]:
        'Перечитка открытых задач группы обзвона поставлена в очередь. ' +
        'Итог — в состоянии хранилища задач.',
};

const ALREADY_RUNNING_MESSAGE =
    'У портала уже ждёт или идёт перечитка задач — новая не поставлена. ' +
    'Дождитесь окончания и посмотрите состояние хранилища задач.';

/** Что поставить из админки: портал и что перечитать. */
export interface KpiTaskStoreReloadInput {
    domain: string;
    scope: KpiTaskStoreReloadScope;
}

/** Данные джобы очереди, нужные для проверки «уже идёт». */
interface BusyJobData {
    kind?: unknown;
    domain?: unknown;
}

@Injectable()
export class KpiTaskStoreJobsService {
    private readonly logger = new Logger(KpiTaskStoreJobsService.name);

    constructor(
        private readonly dispatcher: QueueDispatcherService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly redis: RedisService,
    ) {}

    /**
     * Кнопка админки: полная перечитка или перечитка открытых. Портала нет
     * — 404; перечитка уже ждёт или идёт — «уже идёт», новая не ставится.
     */
    async reload(
        input: KpiTaskStoreReloadInput,
        now: Date = new Date(),
    ): Promise<KpiTaskStoreReloadResult> {
        const { domain, scope } = input;
        await this.portals.requirePortalId(domain);
        const kind = KPI_TASK_STORE_RELOAD_KIND[scope];
        if (
            !(await this.takeMarker(domain)) ||
            (await this.hasBusyReload(domain))
        ) {
            return {
                domain,
                scope,
                kind,
                status: KPI_TASK_STORE_RELOAD_STATUS.alreadyRunning,
                message: ALREADY_RUNNING_MESSAGE,
                jobId: null,
            };
        }
        const jobId = await this.enqueue({
            kind,
            domain,
            trigger: KPI_TASK_STORE_TRIGGER.admin,
            slot: String(now.getTime()),
        });
        return {
            domain,
            scope,
            kind,
            status: KPI_TASK_STORE_RELOAD_STATUS.queued,
            message: QUEUED_MESSAGE[scope],
            jobId,
        };
    }

    /**
     * Поставить проход в очередь (расписание и кнопка): jobId — из джобы,
     * повтор с тем же jobId Bull не примет. `delayMs` — отложить (повтор
     * после занятой полосы портала). Вернуть jobId.
     */
    async enqueue(job: KpiTaskStoreJob, delayMs?: number): Promise<string> {
        const jobId = kpiTaskStoreJobId(job);
        await this.dispatcher.dispatch<KpiTaskStoreJob>(
            KPI_TASK_STORE_QUEUE,
            KPI_TASK_STORE_JOB_NAME,
            job,
            jobId,
            delayMs
                ? { ...KPI_TASK_STORE_JOB_OPTIONS, delay: delayMs }
                : KPI_TASK_STORE_JOB_OPTIONS,
        );
        // Дочитка по расписанию ставится каждый интервал у каждого портала —
        // в журнал она идёт своей строкой итога, постановка — только debug.
        const line = `${KPI_TASK_STORE_LOG_TAG} ${job.domain} ${job.kind} (${job.trigger}) → ${jobId}`;
        if (job.trigger === KPI_TASK_STORE_TRIGGER.schedule) {
            this.logger.debug(line);
        } else {
            this.logger.log(line);
        }
        return jobId;
    }

    /**
     * Поставить, только если джобы с таким jobId в очереди ещё нет (в любом
     * состоянии, в том числе выполненной): ночной тик раз в минуту не
     * ставит и не пишет в журнал повтор. Поставлена — jobId, уже была — null.
     */
    async enqueueOnce(job: KpiTaskStoreJob): Promise<string | null> {
        const queue = this.dispatcher.getQueue(KPI_TASK_STORE_QUEUE);
        if (await queue.getJob(kpiTaskStoreJobId(job))) return null;
        return this.enqueue(job);
    }

    /**
     * Есть ли у портала ждущий, отложенный или идущий проход любого вида:
     * дочитка по расписанию не ставится поверх него.
     */
    async hasPendingJob(domain: string): Promise<boolean> {
        return this.hasBusyJob(domain, KPI_TASK_STORE_JOB_KINDS);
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

    /** Есть ли у портала ждущая или идущая перечитка (полная или открытых). */
    private hasBusyReload(domain: string): Promise<boolean> {
        return this.hasBusyJob(domain, RELOAD_KINDS);
    }

    /** Есть ли у портала ждущая, отложенная или идущая джоба одного из видов. */
    private async hasBusyJob(
        domain: string,
        kinds: readonly KpiTaskStoreJobKind[],
    ): Promise<boolean> {
        const queue = this.dispatcher.getQueue(KPI_TASK_STORE_QUEUE);
        const jobs = await queue.getJobs([...BUSY_JOB_STATES]);
        return jobs.some(job => {
            const data = (job?.data ?? {}) as BusyJobData;
            return (
                data.domain === domain &&
                (kinds as readonly unknown[]).includes(data.kind)
            );
        });
    }
}
