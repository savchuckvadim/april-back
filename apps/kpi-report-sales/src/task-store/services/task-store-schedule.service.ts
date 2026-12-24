import { Injectable, Logger } from '@nestjs/common';
import { runAsBackground } from '@lib/core/call-context';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import {
    isKpiTaskStoreSchemaMissing,
    KPI_TASK_STORE_JOB_KIND,
    KPI_TASK_STORE_LOG_TAG,
    KPI_TASK_STORE_TRIGGER,
    KpiTaskStoreJobsService,
    KpiTaskStoreSettingsReader,
    KpiTaskSyncRepository,
    type KpiTaskStorePortalSettings,
} from '@lib/kpi-task-store';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import { dueLocalClock } from '@lib/sales-ai-analytics';
import { DAY_STORE_TOP_UP_WINDOW } from '../../day-store/constants/day-store-gate.const';
import {
    portalHourOf,
    portalTimeZone,
} from '../../day-store/lib/day-store-clock.util';
import {
    KPI_TASK_STORE_CALENDAR_CALL_SOURCE,
    KPI_TASK_STORE_DAY_LEAD_MS,
    KPI_TASK_STORE_NIGHT_SLOT,
} from '../constants/task-store.const';
import {
    isDeltaDue,
    minuteSlot,
    nightlyPassKind,
} from '../lib/task-store-plan.util';
import { KpiTaskStoreScheduleMarkService } from './task-store-schedule-mark.service';

/** Местное время портала внутри грубого окна дня (без Битрикса). */
const inDayWindow = (domain: string, now: Date): boolean => {
    const { hour } = portalHourOf(domain, now);
    return (
        hour >= DAY_STORE_TOP_UP_WINDOW.fromHour &&
        hour < DAY_STORE_TOP_UP_WINDOW.toHour
    );
};

/**
 * Расписание хранилища задач (тик раз в минуту, порталы с режимом не
 * «Выключено», по одному; работа — в воркере очереди):
 *  - ночь, 03:30 по поясу портала: полная перечитка (нет полной, ночь на
 *    воскресенье, полная старше 7 суток, курсор дочитки отстал; смену
 *    группы видит воркер) или перечитка открытых; jobId — портал + местная
 *    дата, повторный тик не ставит и не пишет в журнал;
 *  - день: есть полная загрузка, курсор не отстал, с прошлой дочитки по
 *    расписанию (метка в Redis, дочитки на входе её не трогают) прошёл
 *    интервал портала, рабочее время портала или час до его начала —
 *    дочитка; jobId — портал + минута, поверх ждущего прохода портала не
 *    ставится.
 * Первая загрузка — только ночью (или кнопкой в админке). Без
 * bitrix-состояния: календарь портала — через PortalWorkingHoursService.
 */
@Injectable()
export class KpiTaskStoreScheduleService {
    private readonly logger = new Logger(KpiTaskStoreScheduleService.name);

    constructor(
        private readonly settings: KpiTaskStoreSettingsReader,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiTaskSyncRepository,
        private readonly workingHours: PortalWorkingHoursService,
        private readonly jobs: KpiTaskStoreJobsService,
        private readonly marks: KpiTaskStoreScheduleMarkService,
    ) {}

    /** Ставит проходы порталам, которым пора; возвращает jobId. */
    async runDue(clock: () => Date = () => new Date()): Promise<string[]> {
        const portals = await this.settings.enabledPortals();
        const queued: string[] = [];
        for (const portal of portals) {
            try {
                const jobId = await this.planPortal(portal, clock());
                if (jobId) queued.push(jobId);
            } catch (error) {
                const reason = isKpiTaskStoreSchemaMissing(error)
                    ? 'таблиц хранилища задач в базе нет — миграции не применены'
                    : (error as Error).message;
                this.logger.warn(
                    `${KPI_TASK_STORE_LOG_TAG} ${portal.domain}: расписание — ${reason}`,
                );
            }
        }
        return queued;
    }

    private async planPortal(
        portal: KpiTaskStorePortalSettings,
        now: Date,
    ): Promise<string | null> {
        const { domain } = portal;
        const portalId = await this.portals.requirePortalId(domain);
        const sync = await this.syncs.find(portalId);
        const night = dueLocalClock(
            now,
            portalTimeZone(domain),
            KPI_TASK_STORE_NIGHT_SLOT,
        );
        if (night) {
            return this.jobs.enqueueOnce({
                kind: nightlyPassKind(sync, night.weekday, now),
                domain,
                trigger: KPI_TASK_STORE_TRIGGER.nightly,
                slot: night.date,
            });
        }
        const lastScheduled = await this.marks.lastScheduledDelta(domain);
        if (!isDeltaDue(sync, portal.refreshIntervalMin, now, lastScheduled)) {
            return null;
        }
        if (!inDayWindow(domain, now)) return null;
        if (!(await this.isActive(domain, now))) return null;
        if (await this.jobs.hasPendingJob(domain)) return null;
        return this.jobs.enqueue({
            kind: KPI_TASK_STORE_JOB_KIND.delta,
            domain,
            trigger: KPI_TASK_STORE_TRIGGER.schedule,
            slot: minuteSlot(now),
        });
    }

    /** Рабочее время или час до него — календарь спрашивается фоновым классом. */
    private isActive(domain: string, now: Date): Promise<boolean> {
        return runAsBackground(
            KPI_TASK_STORE_CALENDAR_CALL_SOURCE,
            async () => {
                const soon = new Date(
                    now.getTime() + KPI_TASK_STORE_DAY_LEAD_MS,
                );
                return (
                    (await this.workingHours.isWorkingTime(domain, now)) ||
                    (await this.workingHours.isWorkingTime(domain, soon))
                );
            },
        );
    }
}
