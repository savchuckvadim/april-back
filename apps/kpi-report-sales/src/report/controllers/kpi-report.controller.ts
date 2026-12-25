import { Body, Controller, HttpCode, Logger, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PBXService } from '@/modules/pbx';
import { ReportGetRequestDto } from '../dto/kpi-report-request.dto';
import { KpiReportGetResponseDto } from '../dto/kpi-report-response.dto';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';
import { GetCallingStatisticDto } from '../dto/calling-statistic.dto';
import { CallingStatisticResponseDto } from '../dto/calling-statistic-response.dto';
import { CallingStatisticUseCase } from '../use-cases/kpi-calling-statistic.use-case';
import { ReportData } from '../../shared/dto/kpi.dto';
import { ICallingStatisticResult } from '../types/calling-statistic.type';
import { ReportResultCacheService } from '../cache/report-result-cache.service';
import { KPI_REPORT_WS_EVENTS } from '../constants/report-queue.const';
import { KpiReportQueueService } from '../services/kpi-report-queue.service';
import { ReportViewSettingsReader } from '../services/report-view-settings.reader';
import { DayStoreReportSource } from '../../day-store/report-source/day-store-report.source';

/**
 * KPI-отчёт и статистика звонков. Два режима (поле mode):
 *  - queue — «кэш-синхронно + очередь при промахе» (ai/rules/
 *    heavy-endpoint-queue.md): конверт из кэша или Bull-job —
 *    `KpiReportQueueService`; compute только в SalesKpiReportQueueProcessor;
 *  - sync (default) — легаси-путь старого фронта: расчёт в HTTP-запросе,
 *    сырой массив в ответе. После перевода фронта будет удалён.
 */
@ApiTags('Sales Report')
@Controller('kpi-report')
export class KpiReportController {
    private readonly logger = new Logger(KpiReportController.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly resultCache: ReportResultCacheService,
        private readonly viewSettings: ReportViewSettingsReader,
        private readonly dayStore: DayStoreReportSource,
        private readonly queueMode: KpiReportQueueService,
    ) {}

    @Post('get')
    @HttpCode(200)
    @ApiOperation({
        summary: 'KPI-отчёт отдела продаж',
        description:
            'Показатели KPI по сотрудникам за период (счётчики действий из ' +
            'списка sales_kpi портала). Режим queue: мгновенный ответ ' +
            '{status: ready|partial|queued|error}; готовый отчёт приходит ' +
            `WS-событием ${KPI_REPORT_WS_EVENTS.REPORT_DONE} на socketId ` +
            '(всем сокетам, ждущим тот же отчёт) либо поллингом (повторный ' +
            'POST до status ready). С progressive: пока итог считается — ' +
            `промежуточный ответ (status partial, WS ${KPI_REPORT_WS_EVENTS.REPORT_PARTIAL}; ` +
            'предварительность — dataAsOf и pending), итог — как без флага; ' +
            'без флага промежуточный конверт отдаётся как queued. Даты: ' +
            'YYYY-MM-DD (обе границы включительно) или легаси DD.MM.YYYY ' +
            '(dateTo эксклюзивна). Без mode — легаси-синхронный расчёт, ' +
            'ответ сырым массивом ReportData[]. Период целиком в прошлых ' +
            'месяцах хранится в кэше 180 дней (в ответе closedPeriod и ' +
            'generatedAt); пересчёт — forceRefresh: true.',
    })
    @ApiBody({ type: ReportGetRequestDto })
    @ApiOkResponse({
        type: KpiReportGetResponseDto,
        description:
            'Конверт {status, data?, requestKey, generatedAt?, closedPeriod?, ' +
            'dataAsOf?, pending?, plans?, message?}; в легаси-режиме (без ' +
            'mode) — сырой массив ReportData[].',
    })
    async getReport(
        @Body() dto: ReportGetRequestDto,
    ): Promise<KpiReportGetResponseDto | ReportData[]> {
        if (dto.mode === 'queue') {
            return this.queueMode.report(dto);
        }
        this.logger.warn(
            `[${dto.domain}] deprecated sync-режим kpi-report/get — ` +
                'переведите клиент на mode=queue',
        );
        const reportKpiUseCase = new ReportKpiUseCase();
        await reportKpiUseCase.init(
            dto.domain,
            this.pbx,
            this.resultCache,
            await this.viewSettings.read(dto.domain),
            this.dayStore,
        );
        return await reportKpiUseCase.generateKpiReport(
            dto.filters,
            new Date(),
            { forceRefresh: dto.forceRefresh === true },
        );
    }

    @Post('calling-statistic')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Счётная статистика звонков',
        description:
            'Счётчики звонков по 6 бакетам длительности на сотрудника ' +
            '(result_total voximplant.statistic.get, строки не выгружаются). ' +
            'Режим queue: мгновенный ответ {status: ready|queued|error}; ' +
            `готовый результат — WS ${KPI_REPORT_WS_EVENTS.CALLING_DONE} ` +
            '(всем сокетам, ждущим тот же результат) либо поллинг. Даты: ' +
            'YYYY-MM-DD (включительно) или легаси ' +
            'DD.MM.YYYY (dateTo эксклюзивна). Дроп команд лимитером — ' +
            'громкая ошибка расчёта, а не тихо неполные счётчики ' +
            '(инцидент 2026-07-28). Без mode — легаси-синхронный расчёт, ' +
            'ответ сырым массивом. Период целиком в прошлых месяцах ' +
            'хранится в кэше 180 дней (в ответе closedPeriod и ' +
            'generatedAt); пересчёт — forceRefresh: true.',
    })
    @ApiBody({ type: GetCallingStatisticDto })
    @ApiOkResponse({
        type: CallingStatisticResponseDto,
        description:
            'Конверт {status, data?, requestKey, generatedAt?, closedPeriod?, ' +
            'message?}; в легаси-режиме (без mode) — сырой массив элементов.',
    })
    async getCallingStatistic(
        @Body() dto: GetCallingStatisticDto,
    ): Promise<CallingStatisticResponseDto | ICallingStatisticResult[]> {
        if (dto.mode === 'queue') {
            return this.queueMode.calling(dto);
        }
        this.logger.warn(
            `[${dto.domain}] deprecated sync-режим calling-statistic — ` +
                'переведите клиент на mode=queue',
        );
        const { bitrix } = await this.pbx.init(dto.domain);
        const callingStatisticUseCase = new CallingStatisticUseCase(
            bitrix.api,
            this.resultCache,
            this.dayStore,
        );
        return await callingStatisticUseCase.get(dto, {
            forceRefresh: dto.forceRefresh === true,
        });
    }
}
