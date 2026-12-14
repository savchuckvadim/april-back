import { Injectable, Logger } from '@nestjs/common';
import { QueueDispatcherService } from '@/modules/queue';
import { isReportDayStoreEnabled } from '@lib/portal-lib/store/app-settings';
import {
    KPI_DAY_STORE_CHECK_JOB_OPTIONS,
    KPI_DAY_STORE_JOB_KIND,
    KPI_DAY_STORE_JOB_NAME,
    KPI_DAY_STORE_QUEUE,
    kpiDayStoreCheckJobId,
} from '@lib/kpi-day-store';
import type { ReportGetFiltersDto } from '../../report/dto/kpi-report-request.dto';
import type { ResolvedReportViewOptions } from '../../report/lib/report-view-options';
import type { ReportData } from '../../shared/dto/kpi.dto';
import { normalizeReportPeriod } from '../../shared/lib/date-util';
import { DAY_STORE_CHECK_LOG_TAG } from '../constants/day-store.const';
import type { DayStoreCheckJob } from '../lib/day-store-check-job.type';
import { portalToday } from '../lib/day-store-clock.util';
import {
    toReportCounts,
    usersKeyOf,
} from '../lib/day-store-report-counts.util';
import { DayStoreModeReader } from './day-store-mode.reader';

/** Готовый отчёт из Битрикса и то, как он считался. */
export interface DayStoreReportForCheck {
    domain: string;
    filters: ReportGetFiltersDto;
    report: readonly ReportData[];
    view: ResolvedReportViewOptions;
    /** Неполные ячейки старого отчёта (`ReportKpiUseCase.truncatedCells`). */
    truncated: readonly string[];
}

/**
 * Постановка сверки из воркера KPI-отчёта: режим портала не off и период
 * целиком в закрытых днях (до вчера по местному времени портала) — джоба
 * сверки в очередь хранилища с компактными счётчиками отчёта. Период,
 * задевающий сегодня, не сверяется: хранилище за сегодня всегда отстаёт
 * или опережает момент старого отчёта. jobId — портал, период, состав
 * сотрудников (повтор того же отчёта дубля не ставит).
 */
@Injectable()
export class DayStoreCheckDispatcher {
    private readonly logger = new Logger(DayStoreCheckDispatcher.name);

    constructor(
        private readonly modes: DayStoreModeReader,
        private readonly dispatcher: QueueDispatcherService,
    ) {}

    /** Поставить сверку; не ставили — null (режим off или период с сегодня). */
    async enqueueFromReport(
        input: DayStoreReportForCheck,
        now: Date = new Date(),
    ): Promise<string | null> {
        const { domain, filters } = input;
        if (!isReportDayStoreEnabled(await this.modes.mode(domain))) {
            return null;
        }
        const period = normalizeReportPeriod(filters.dateFrom, filters.dateTo);
        const range = { from: period.fromIso, to: period.toIsoInclusive };
        if (range.to >= portalToday(domain, now)) {
            this.logger.log(
                `${DAY_STORE_CHECK_LOG_TAG} ${domain} ${range.from}…${range.to}: ` +
                    'период задевает сегодня — не сверяем',
            );
            return null;
        }
        const job: DayStoreCheckJob = {
            kind: KPI_DAY_STORE_JOB_KIND.check,
            domain,
            ...range,
            departament: filters.departament.map(user => ({
                ID: String(user.ID),
                NAME: user.NAME,
                LAST_NAME: user.LAST_NAME,
            })),
            view: input.view,
            baseline: toReportCounts(input.report),
            truncated: [...input.truncated],
        };
        const jobId = kpiDayStoreCheckJobId(
            domain,
            range,
            usersKeyOf(job.departament.map(user => user.ID)),
        );
        await this.dispatcher.dispatch<DayStoreCheckJob>(
            KPI_DAY_STORE_QUEUE,
            KPI_DAY_STORE_JOB_NAME,
            job,
            jobId,
            KPI_DAY_STORE_CHECK_JOB_OPTIONS,
        );
        return jobId;
    }
}
