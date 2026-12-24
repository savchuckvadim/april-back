import { Injectable, Logger } from '@nestjs/common';
import { runAsCallSource } from '@lib/core/call-context';
import {
    KPI_TASK_STORE_JOB_KIND,
    KPI_TASK_STORE_LOG_TAG,
    KPI_TASK_STORE_TRIGGER,
    KpiTaskStoreJobsService,
    KpiTaskStoreSettingsReader,
    type KpiTaskStoreJob,
} from '@lib/kpi-task-store';
import { isReportTaskStoreEnabled } from '@lib/portal-lib/store/app-settings';
import { PortalBackgroundLaneService } from '../../portal-background-lane';
import {
    KPI_TASK_STORE_BUSY_RETRY_DELAY_MS,
    KPI_TASK_STORE_BUSY_RETRY_MAX,
    KPI_TASK_STORE_CALL_OPERATION,
    KPI_TASK_STORE_CALL_SOURCE,
    KPI_TASK_STORE_KIND_TITLES,
    KPI_TASK_STORE_TRIGGER_TITLES,
} from '../constants/task-store.const';
import {
    KPI_TASK_STORE_PASS_OUTCOME,
    type KpiTaskStorePassResult,
} from '../lib/task-store-pass.types';
import { KpiTaskHistoryWarmUpService } from './task-history-warm-up.service';
import { KpiTaskStoreScheduleMarkService } from './task-store-schedule-mark.service';
import {
    KpiTaskStorePassService,
    type KpiTaskStorePassOptions,
} from './task-store-pass.service';

/** Чем кончилась джоба (для тестов и журнала). */
export const KPI_TASK_STORE_JOB_RESULT = {
    /** Проход выполнен (исход — в `pass`). */
    ran: 'ran',
    /** Режим портала «Выключено» — не по кнопке ничего не делаем. */
    off: 'off',
    /** Полоса или замок заняты: дочитка — до следующего тика, остальное — повтор. */
    busy: 'busy',
} as const;
export type KpiTaskStoreJobResult =
    | {
          status: typeof KPI_TASK_STORE_JOB_RESULT.ran;
          pass: KpiTaskStorePassResult;
      }
    | { status: typeof KPI_TASK_STORE_JOB_RESULT.off }
    | {
          status: typeof KPI_TASK_STORE_JOB_RESULT.busy;
          reason: string;
          retried: boolean;
      };

/** Дочитка по расписанию (метка расписания и прогрев истории — только у неё). */
const isScheduledDelta = (job: KpiTaskStoreJob): boolean =>
    job.trigger === KPI_TASK_STORE_TRIGGER.schedule &&
    job.kind === KPI_TASK_STORE_JOB_KIND.delta;

/**
 * Джоба очереди хранилища задач: режим портала (кнопка админки идёт и при
 * «Выключено» — базу можно загрузить заранее), фоновая полоса портала
 * (`queueIfBusy`: занята — метка «жду» даёт приоритет перед фоном
 * дайджеста), фоновый класс вызовов, проход. Полоса или замок заняты:
 * дочитка по расписанию пропускается до следующего тика, ночной проход и
 * кнопка — повтор отложенной джобой через минуту (до 30 раз). Дочитка по
 * расписанию, которая отработала (удачно, со сбоем или пропуском), ставит
 * метку расписания — интервал до следующей считается от неё. После
 * удачной дочитки по расписанию — прогрев истории задач для дайджеста тем
 * же инстансом и под той же полосой. Без bitrix-состояния.
 */
@Injectable()
export class KpiTaskStoreJobRunner {
    private readonly logger = new Logger(KpiTaskStoreJobRunner.name);

    constructor(
        private readonly settings: KpiTaskStoreSettingsReader,
        private readonly lane: PortalBackgroundLaneService,
        private readonly passes: KpiTaskStorePassService,
        private readonly jobs: KpiTaskStoreJobsService,
        private readonly warmUp: KpiTaskHistoryWarmUpService,
        private readonly marks: KpiTaskStoreScheduleMarkService,
    ) {}

    async run(job: KpiTaskStoreJob): Promise<KpiTaskStoreJobResult> {
        const head = `${KPI_TASK_STORE_LOG_TAG} ${job.domain} ${KPI_TASK_STORE_KIND_TITLES[job.kind]} (${KPI_TASK_STORE_TRIGGER_TITLES[job.trigger]})`;
        if (job.trigger !== KPI_TASK_STORE_TRIGGER.admin) {
            const { mode } = await this.settings.forDomain(job.domain);
            if (!isReportTaskStoreEnabled(mode)) {
                this.logger.log(`${head}: режим «Выключено» — пропуск`);
                return { status: KPI_TASK_STORE_JOB_RESULT.off };
            }
        }
        const lane = await this.lane.tryRun(
            job.domain,
            () =>
                runAsCallSource(
                    KPI_TASK_STORE_CALL_SOURCE,
                    KPI_TASK_STORE_CALL_OPERATION,
                    () =>
                        this.passes.run(
                            job.domain,
                            job.kind,
                            this.optionsOf(job),
                        ),
                ),
            { queueIfBusy: true },
        );
        if (!lane.ran) {
            return this.busy(job, head, 'фоновая полоса портала занята');
        }
        const pass = lane.value;
        if (pass.outcome === KPI_TASK_STORE_PASS_OUTCOME.locked) {
            return this.busy(job, head, pass.reason ?? 'замок занят');
        }
        if (isScheduledDelta(job)) {
            await this.marks.markScheduledDelta(job.domain, new Date());
        }
        if (pass.outcome === KPI_TASK_STORE_PASS_OUTCOME.skipped) {
            const line = `${head}: пропуск — ${pass.reason ?? ''}`;
            if (job.trigger === KPI_TASK_STORE_TRIGGER.schedule)
                this.logger.debug(line);
            else this.logger.log(line);
        }
        return { status: KPI_TASK_STORE_JOB_RESULT.ran, pass };
    }

    private optionsOf(job: KpiTaskStoreJob): KpiTaskStorePassOptions {
        const scheduledDelta = isScheduledDelta(job);
        return {
            // Фон: лимит времени метода — ждать сброса окна.
            waitForLimit: true,
            upgradeOpenToFull: job.trigger === KPI_TASK_STORE_TRIGGER.nightly,
            ...(scheduledDelta
                ? {
                      afterDone: async after => {
                          await this.warmUp.warm(after);
                      },
                  }
                : {}),
        };
    }

    /** Полоса или замок заняты: дочитка — следующий тик, ночь и кнопка — повтор через минуту. */
    private async busy(
        job: KpiTaskStoreJob,
        head: string,
        reason: string,
    ): Promise<KpiTaskStoreJobResult> {
        const result = {
            status: KPI_TASK_STORE_JOB_RESULT.busy,
            reason,
        } as const;
        if (job.trigger === KPI_TASK_STORE_TRIGGER.schedule) {
            this.logger.debug(
                `${head}: ${reason} — пропуск до следующего тика`,
            );
            return { ...result, retried: false };
        }
        const attempt = (job.attempt ?? 0) + 1;
        if (attempt > KPI_TASK_STORE_BUSY_RETRY_MAX) {
            this.logger.warn(
                `${head}: ${reason} — после ${KPI_TASK_STORE_BUSY_RETRY_MAX} повторов проход не выполнен`,
            );
            return { ...result, retried: false };
        }
        await this.jobs.enqueue(
            { ...job, attempt },
            KPI_TASK_STORE_BUSY_RETRY_DELAY_MS,
        );
        this.logger.log(
            `${head}: ${reason} — повтор через ${KPI_TASK_STORE_BUSY_RETRY_DELAY_MS / 1000} с ` +
                `(попытка ${attempt} из ${KPI_TASK_STORE_BUSY_RETRY_MAX})`,
        );
        return { ...result, retried: true };
    }
}
