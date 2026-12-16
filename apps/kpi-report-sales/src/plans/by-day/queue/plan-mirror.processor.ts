import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from 'src/modules/queue/constants/queue-names.enum';
import { JobNames } from 'src/modules/queue/constants/job-names.enum';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_BUSY_DELAY_MS,
    PLAN_MIRROR_CALENDAR_DELAY_MS,
    PLAN_MIRROR_CALENDAR_MAX_WAIT_MS,
} from '../constants/plan-days.const';
import {
    planMirrorCalendarAlert,
    planMirrorFailedAlert,
    type PlanMirrorJob,
} from '../constants/plan-mirror.const';
import {
    PlanMirrorBusyError,
    PlanMirrorService,
} from '../services/plan-mirror.service';
import { PlanMirrorQueue } from '../services/plan-mirror.queue';
import { PlanCalendarUnavailableError } from '../services/plan-work-calendar.service';
import { PlansByDayReader } from '../services/plans-by-day.reader';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Параллельность обработчика зеркала — 0: свой цикл выборки Bull не
 * заводится (на проде у SALES_KPI_REPORT 17 циклов по одному на каждый
 * именованный обработчик kpi-report-sales — с зеркалом было бы 18). Bull
 * 4.16.5: `Queue#run(0)` не создаёт ни одного `processJobs`, а
 * `Queue#processJob` берёт обработчик по имени задачи
 * (`this.handlers[job.name]`) — задачу зеркала исполняет любой из уже
 * идущих циклов очереди этого процесса.
 */
export const PLAN_MIRROR_PROCESS_CONCURRENCY = 0;

/**
 * Воркер зеркала планов в поля пользователя (очередь SALES_KPI_REPORT,
 * JobNames.SALES_KPI_PLAN_MIRROR). Настройку выключили, пока задача ждала, —
 * ничего не пишет. Начиная запись, открывает новый круг задач портала.
 *
 * Без своей параллельности (см. PLAN_MIRROR_PROCESS_CONCURRENCY): задачу
 * берут циклы остальных обработчиков очереди, поэтому две задачи одного
 * портала могут взяться одновременно — порядок держит замок портала, а
 * jobId по порталу и кругу не даёт копиться ждущим.
 *
 * Откладывание без счёта попыток и без отметки сбоя (новой задачей):
 *  - замок портала занят — через 30 секунд, без тревоги;
 *  - календарь РФ только запасной или график портала временно не читается
 *    — через 15 минут; так — не дольше 6 часов с первого отказа, затем одна
 *    тревога (поля догонит ночное зеркало, записать сейчас — mirror/run).
 * Иная ошибка — Bull повторяет; на последней попытке — тревога: поля не
 * обновлены, зеркало повторится ночью, записать сейчас — ручка mirror/run.
 */
@Processor(QueueNames.SALES_KPI_REPORT)
export class PlanMirrorProcessor {
    private readonly logger = new Logger(PlanMirrorProcessor.name);

    constructor(
        private readonly mirrors: PlanMirrorService,
        private readonly settings: PlansByDayReader,
        private readonly queue: PlanMirrorQueue,
    ) {}

    @Process({
        name: JobNames.SALES_KPI_PLAN_MIRROR,
        concurrency: PLAN_MIRROR_PROCESS_CONCURRENCY,
    })
    async handle(job: Job<PlanMirrorJob>): Promise<void> {
        const { domain, kind } = job.data;
        if (!(await this.settings.enabled(domain))) {
            this.logger.log(
                `${PLAN_DAYS_LOG_TAG} ${domain}: планы по дням выключены — зеркало (${kind}) не пишется`,
            );
            return;
        }
        await this.queue.beginRound(domain);
        try {
            await this.mirrors.mirror(domain);
        } catch (error) {
            if (error instanceof PlanMirrorBusyError) {
                await this.postpone(job.data, PLAN_MIRROR_BUSY_DELAY_MS);
                return;
            }
            if (error instanceof PlanCalendarUnavailableError) {
                await this.waitCalendar(job.data, error);
                return;
            }
            this.alertIfLast(job, error);
            throw error;
        }
    }

    /** Та же задача позже, попытки не тратятся. */
    private async postpone(
        data: PlanMirrorJob,
        delayMs: number,
        calendarSince: string | undefined = data.calendarSince,
    ): Promise<void> {
        const queued = await this.queue.enqueue(data.domain, data.kind, {
            delayMs,
            calendarSince,
        });
        this.logger.log(
            `${PLAN_DAYS_LOG_TAG} ${data.domain}: зеркало (${data.kind}) — ` +
                (queued
                    ? `отложено на ${Math.round(delayMs / 1000)} с`
                    : 'не отложено, догонит ночное зеркало'),
        );
    }

    /**
     * Календарь не готов: отложить на 15 минут, пока с первого отказа не
     * прошло 6 часов; прошло — одна тревога, задача завершается.
     */
    private async waitCalendar(
        data: PlanMirrorJob,
        error: PlanCalendarUnavailableError,
    ): Promise<void> {
        const now = Date.now();
        const parsed = Date.parse(data.calendarSince ?? '');
        const since = Number.isFinite(parsed) ? parsed : now;
        if (now - since < PLAN_MIRROR_CALENDAR_MAX_WAIT_MS) {
            await this.postpone(
                data,
                PLAN_MIRROR_CALENDAR_DELAY_MS,
                new Date(since).toISOString(),
            );
            return;
        }
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${planMirrorCalendarAlert(data.domain, data.kind, new Date(since).toISOString(), error.message)}`,
            { telegram: true, domain: data.domain },
        );
    }

    /** Последняя попытка — тревога в журнал и Telegram. */
    private alertIfLast(job: Job<PlanMirrorJob>, error: unknown): void {
        const attempts = job.opts.attempts ?? 1;
        if (job.attemptsMade + 1 < attempts) return;
        const { domain, kind } = job.data;
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${planMirrorFailedAlert(domain, kind, attempts, messageOf(error))}`,
            { telegram: true, domain },
        );
    }
}
