import { BadRequestException, Injectable } from '@nestjs/common';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { DayStoreReportSource } from '../../day-store/report-source/day-store-report.source';
import type { ReportData } from '../../shared/dto/kpi.dto';
import {
    normalizeReportPeriod,
    NormalizedReportPeriod,
    ReportPeriodError,
} from '../../shared/lib/date-util';
import {
    buildCallingStatJobId,
    buildCallingStatResultKey,
    buildKpiReportJobId,
    buildKpiReportResultKey,
    buildReportRequestKey,
    buildReportUsersKey,
} from '../cache/report-cache-key.util';
import {
    CachedReportResponse,
    toCachedReportResponse,
} from '../cache/report-cached-response.util';
import { ReportResultCacheService } from '../cache/report-result-cache.service';
import {
    CALLING_STAT_CACHE_APP,
    KPI_REPORT_CACHE_APP,
} from '../constants/report-queue.const';
import type { GetCallingStatisticDto } from '../dto/calling-statistic.dto';
import type { CallingStatisticResponseDto } from '../dto/calling-statistic-response.dto';
import type { ReportGetRequestDto } from '../dto/kpi-report-request.dto';
import type { KpiReportGetResponseDto } from '../dto/kpi-report-response.dto';
import type {
    CallingStatisticJob,
    ReportKpiJob,
} from '../dto/report-kpi.job.dto';
import { ReportJobScheduler } from './report-job.scheduler';
import { ReportViewSettingsReader } from './report-view-settings.reader';
import { ReportPlansAttacher } from './report-plans.attacher';

/**
 * Режим queue KPI-отчёта и статистики звонков («кэш-синхронно + очередь
 * при промахе», ai/rules/heavy-endpoint-queue.md): конверт из кэша или
 * задача воркеру. Ключ кэша и jobId — по периоду, составу, виду отчёта и
 * режиму хранилища (флаг кладётся в задачу — воркер режим не перечитывает);
 * в режиме `on` «Пересчитать» не удваивает расчёт (`ReportJobScheduler`).
 * Планы по дням (`report_plans_by_day`, прочитано тем же чтением настроек,
 * что вид отчёта): готовый ответ из кэша получает поле `plans`, задача
 * воркера — флаг `plansByDay` (воркер кладёт планы в WS-событие); в кэш
 * результата планы не попадают. Выключено — как раньше. Без
 * bitrix-состояния.
 */
@Injectable()
export class KpiReportQueueService {
    constructor(
        private readonly jobs: ReportJobScheduler,
        private readonly resultCache: ReportResultCacheService,
        private readonly viewSettings: ReportViewSettingsReader,
        private readonly dayStore: DayStoreReportSource,
        private readonly plans: ReportPlansAttacher,
    ) {}

    async report(dto: ReportGetRequestDto): Promise<KpiReportGetResponseDto> {
        const period = this.periodOr400(
            dto.filters.dateFrom,
            dto.filters.dateTo,
        );
        const usersKey = buildReportUsersKey(
            dto.filters.departament.map(user => user.ID),
        );
        // Состав колонок — по настройкам вида отчёта, режим хранилища `on` —
        // свой хвост: переключение не выдаёт прежний отчёт за новый.
        const { view: variant, plansByDay } =
            await this.viewSettings.readForReport(dto.domain);
        const dayStore = await this.dayStore.isOn(dto.domain);
        const { fromIso, toIsoInclusive } = period;
        const resultKey = buildKpiReportResultKey(
            fromIso,
            toIsoInclusive,
            usersKey,
            variant,
            dayStore,
        );
        const requestKey = buildReportRequestKey(
            fromIso,
            toIsoInclusive,
            usersKey,
        );
        const cached = await this.cachedOrDrop<ReportData[]>(
            KPI_REPORT_CACHE_APP,
            dto,
            resultKey,
            requestKey,
            period,
        );
        if (cached) {
            if (!plansByDay || cached.status !== 'ready') return cached;
            return {
                ...cached,
                ...(await this.plans.attach(
                    dto.domain,
                    dto.filters.departament.map(user => user.ID),
                    fromIso,
                    toIsoInclusive,
                )),
            };
        }
        const forceRefresh = dto.forceRefresh === true;
        const jobData: ReportKpiJob = {
            domain: dto.domain,
            // Нормализованные даты: воркер детерминирован между ретраями,
            // легаси- и канон-запросы дают один и тот же job.
            filters: {
                ...dto.filters,
                dateFrom: fromIso,
                dateTo: toIsoInclusive,
            },
            socketId: dto.socketId,
            requestKey,
            resultKey,
            forceRefresh,
            dayStore,
            ...(plansByDay ? { plansByDay: true } : {}),
            ...variant,
        };
        await this.jobs.schedule({
            name: JobNames.SALES_KPI_REPORT_GENERATE,
            app: KPI_REPORT_CACHE_APP,
            domain: dto.domain,
            resultKey,
            jobId: buildKpiReportJobId(
                dto.domain,
                fromIso,
                toIsoInclusive,
                usersKey,
                variant,
                dayStore,
            ),
            data: jobData,
            forceRefresh,
            recountGuard: dayStore,
        });
        return { status: 'queued', requestKey };
    }

    async calling(
        dto: GetCallingStatisticDto,
    ): Promise<CallingStatisticResponseDto> {
        const period = this.periodOr400(
            dto.filters.dateFrom,
            dto.filters.dateTo,
        );
        const usersKey = buildReportUsersKey(
            dto.filters.departament.map(user => user.ID),
        );
        const dayStore = await this.dayStore.isOn(dto.domain);
        const { fromIso, toIsoInclusive } = period;
        const resultKey = buildCallingStatResultKey(
            fromIso,
            toIsoInclusive,
            usersKey,
            dayStore,
        );
        const requestKey = buildReportRequestKey(
            fromIso,
            toIsoInclusive,
            usersKey,
        );
        const cached = await this.cachedOrDrop<
            CallingStatisticResponseDto['data']
        >(CALLING_STAT_CACHE_APP, dto, resultKey, requestKey, period);
        if (cached) return cached;
        const forceRefresh = dto.forceRefresh === true;
        const jobData: CallingStatisticJob = {
            domain: dto.domain,
            filters: {
                ...dto.filters,
                dateFrom: fromIso,
                dateTo: toIsoInclusive,
            },
            socketId: dto.socketId,
            requestKey,
            resultKey,
            forceRefresh,
            dayStore,
        };
        await this.jobs.schedule({
            name: JobNames.SALES_CALLING_STATISTIC,
            app: CALLING_STAT_CACHE_APP,
            domain: dto.domain,
            resultKey,
            jobId: buildCallingStatJobId(
                dto.domain,
                fromIso,
                toIsoInclusive,
                usersKey,
                dayStore,
            ),
            data: jobData,
            forceRefresh,
            recountGuard: dayStore,
        });
        return { status: 'queued', requestKey };
    }

    /**
     * Готовый ответ из кэша либо null — тогда ставим задачу. forceRefresh
     * («Пересчитать») кэш не читает и сразу удаляет прежний конверт: повторный
     * POST поллинга идёт уже без флага и иначе выдал бы старый результат
     * из долгого кэша за свежий.
     */
    private async cachedOrDrop<T>(
        app: string,
        dto: { domain: string; forceRefresh?: boolean },
        resultKey: string,
        requestKey: string,
        period: NormalizedReportPeriod,
    ): Promise<CachedReportResponse<T> | null> {
        if (dto.forceRefresh === true) {
            await this.resultCache.drop(app, dto.domain, resultKey);
            return null;
        }
        return toCachedReportResponse(
            await this.resultCache.getEnvelope<T>(app, dto.domain, resultKey),
            requestKey,
            period.toIsoInclusive,
            new Date(),
        );
    }

    /** Период запроса или 400 с русским сообщением. */
    periodOr400(dateFrom: string, dateTo: string): NormalizedReportPeriod {
        try {
            return normalizeReportPeriod(dateFrom, dateTo);
        } catch (error) {
            if (error instanceof ReportPeriodError) {
                throw new BadRequestException(error.message);
            }
            throw error;
        }
    }
}
