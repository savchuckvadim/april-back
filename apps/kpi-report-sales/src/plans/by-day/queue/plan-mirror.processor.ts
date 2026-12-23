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
import { PlanMirrorCalendarWaitService } from '../services/plan-mirror-calendar-wait.service';
import { PlanMirrorQueue } from '../services/plan-mirror.queue';
import { PlanCalendarUnavailableError } from '../services/plan-work-calendar.service';
import { PlansByDayReader } from '../services/plans-by-day.reader';
import { KPI_WORK } from '../../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../../shared/lib/kpi-call-source.decorator';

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
 * Откладывание без счёта попыток и без отметки сбоя — постановкой, как
 * правка (jobId текущего круга): с идущей задачей воркера не совпадёт, с
 * ждущей задачей того же круга сольётся — у портала одна ждущая:
 *  - замок портала занят — через 30 секунд, без тревоги;
 *  - календарь РФ только запасной или график портала временно не читается
 *    — через 15 минут; так — не дольше 6 часов с первого отказа на портале
 *    (момент — в Redis, общий для задач портала:
 *    PlanMirrorCalendarWaitService), затем одна тревога, окно закрывается
 *    и задача завершается (поля догонит ночное зеркало, записать сейчас —
 *    mirror/run); следующий отказ открывает новое окно — снова 15-минутные
 *    отсрочки до 6 часов.
 * Запись удалась — момент первого отказа календаря стирается.
 * Иная ошибка — Bull повторяет; на последней попытке — тревога: поля не
 * обновлены, зеркало повторится ночью, записать сейчас — ручка mirror/run.
 * Цепочка задач портала кончилась без записи (последняя попытка упала,
 * настройку выключили) — момент первого отказа календаря тоже стирается:
 * иначе следующий отказ через несколько часов застал бы старый момент и
 * сразу дал тревогу без единой отсрочки.
 */
@Processor(QueueNames.SALES_KPI_REPORT)
export class PlanMirrorProcessor {
    private readonly logger = new Logger(PlanMirrorProcessor.name);

    constructor(
        private readonly mirrors: PlanMirrorService,
        private readonly settings: PlansByDayReader,
        private readonly queue: PlanMirrorQueue,
        private readonly calendarWait: PlanMirrorCalendarWaitService,
    ) {}

    @Process({
        name: JobNames.SALES_KPI_PLAN_MIRROR,
        concurrency: PLAN_MIRROR_PROCESS_CONCURRENCY,
    })
    @KpiCallSource(KPI_WORK.planMirror)
    async handle(job: Job<PlanMirrorJob>): Promise<void> {
        const { domain, kind } = job.data;
        if (!(await this.settings.enabled(domain))) {
            this.logger.log(
                `${PLAN_DAYS_LOG_TAG} ${domain}: планы по дням выключены — зеркало (${kind}) не пишется`,
            );
            await this.calendarWait.clear(domain);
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
            if (this.isLastAttempt(job)) {
                await this.calendarWait.clear(domain);
                this.alertFailed(job, error);
            }
            throw error;
        }
        await this.calendarWait.clear(domain);
    }

    /**
     * Та же задача позже, попытки не тратятся: постановка в текущий круг —
     * сливается с ждущей задачей портала, если она уже есть.
     */
    private async postpone(
        data: PlanMirrorJob,
        delayMs: number,
    ): Promise<void> {
        const queued = await this.queue.enqueue(data.domain, data.kind, {
            delayMs,
        });
        this.logger.log(
            `${PLAN_DAYS_LOG_TAG} ${data.domain}: зеркало (${data.kind}) — ` +
                (queued
                    ? `отложено на ${Math.round(delayMs / 1000)} с`
                    : 'не отложено, догонит ночное зеркало'),
        );
    }

    /**
     * Календарь не готов: отложить на 15 минут, пока с первого отказа на
     * портале не прошло 6 часов; прошло — одна тревога, окно закрывается,
     * задача завершается (следующий отказ откроет новое окно). Окно уже
     * закрыл другой воркер (он и поднял тревогу), зеркало записано (ключ
     * стёрт) или Redis недоступен — без тревоги, отложить.
     */
    private async waitCalendar(
        data: PlanMirrorJob,
        error: PlanCalendarUnavailableError,
    ): Promise<void> {
        const now = new Date();
        const since = await this.calendarWait.since(data.domain, now);
        const overdue =
            now.getTime() - since.getTime() >= PLAN_MIRROR_CALENDAR_MAX_WAIT_MS;
        if (
            !overdue ||
            !(await this.calendarWait.closeAfterAlert(data.domain, since))
        ) {
            await this.postpone(data, PLAN_MIRROR_CALENDAR_DELAY_MS);
            return;
        }
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${planMirrorCalendarAlert(data.domain, data.kind, since.toISOString(), error.message)}`,
            { telegram: true, domain: data.domain },
        );
    }

    /** Эта попытка — последняя: Bull больше не повторит задачу. */
    private isLastAttempt(job: Job<PlanMirrorJob>): boolean {
        return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    }

    /** Последняя попытка упала — тревога в журнал и Telegram. */
    private alertFailed(job: Job<PlanMirrorJob>, error: unknown): void {
        const attempts = job.opts.attempts ?? 1;
        const { domain, kind } = job.data;
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${planMirrorFailedAlert(domain, kind, attempts, messageOf(error))}`,
            { telegram: true, domain },
        );
    }
}
