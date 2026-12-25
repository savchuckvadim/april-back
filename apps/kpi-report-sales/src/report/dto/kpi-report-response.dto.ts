import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsArray,
    IsBoolean,
    IsIn,
    IsISO8601,
    IsOptional,
    IsString,
    ValidateNested,
} from 'class-validator';
import { ReportData } from '../../shared/dto/kpi.dto';
import {
    KPI_REPORT_PENDING_COLUMNS,
    KPI_REPORT_RESPONSE_STATUSES,
    type KpiReportPendingColumn,
    type KpiReportResponseStatus,
} from '../constants/report-progressive.const';
import { PlanPeriodDto } from '../../plans/by-day/dto/plan-period.dto';

/**
 * Ответ POST /kpi-report/get в режиме queue.
 * Легаси-режим (без mode) отвечает сырым массивом ReportData[] — описан
 * в description эндпоинта; каноничный контракт для новых клиентов — этот
 * конверт.
 */
export class KpiReportGetResponseDto {
    @ApiProperty({
        description:
            'Статус: ready — отчёт готов (data заполнен); partial — только ' +
            'с progressive: цифры есть, но предварительные (dataAsOf, ' +
            'pending), итог ещё считается — опрос продолжать; queued — ' +
            'расчёт в очереди, результат придёт WS-событием kpi-report:done ' +
            'либо повторным POST (поллинг до status ready); error — расчёт ' +
            'упал (текст в message), повтор — forceRefresh.',
        enum: KPI_REPORT_RESPONSE_STATUSES,
        example: 'ready',
    })
    @IsIn(KPI_REPORT_RESPONSE_STATUSES)
    status: KpiReportResponseStatus;

    @ApiPropertyOptional({
        description:
            'KPI-отчёт по сотрудникам (status ready; при partial — ' +
            'предварительный, колонки из pending в нём не посчитаны).',
        type: [ReportData],
    })
    @IsOptional()
    @Type(() => ReportData)
    @IsArray()
    @ValidateNested({ each: true })
    data?: ReportData[];

    @ApiPropertyOptional({
        description:
            'Эхо ключа запроса `${from}|${to}|${sortedUserIds}` — фронт ' +
            'матчит по нему WS-события и отбрасывает устаревшие ответы.',
        type: String,
        example: '2026-07-01|2026-07-30|12_34',
    })
    @IsOptional()
    @IsString()
    requestKey?: string;

    @ApiPropertyOptional({
        description:
            'Когда результат рассчитан (дата и время в формате ISO 8601). ' +
            'Приходит со статусом ready — фронт показывает её рядом с ' +
            'кнопкой «Пересчитать»; у partial — когда записаны ' +
            'предварительные цифры.',
        type: String,
        example: '2026-11-12T07:40:12.000Z',
    })
    @IsOptional()
    @IsISO8601()
    generatedAt?: string;

    @ApiPropertyOptional({
        description:
            'Период целиком лежит в прошлых месяцах: результат хранится ' +
            '180 дней и сам не пересчитывается, пересчёт — запросом с ' +
            'forceRefresh: true. Приходит со статусом ready и partial.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    closedPeriod?: boolean;

    @ApiPropertyOptional({
        description:
            'Готовые планы сотрудников за период отчёта — только когда на ' +
            'портале включены планы по дням (report_plans_by_day) и статус ' +
            'ready или partial; то же поле приходит в WS-событиях ' +
            'kpi-report:done и kpi-report:partial. Для ' +
            'каждого сотрудника отчёта и каждого показателя каталога планов — ' +
            'план периода: сумма планов дней (норма на рабочие дни графика ' +
            'портала × доля дня, правки на дату), без округления — округлять ' +
            'при показе; null — план не задан. По этим числам фронт строит ' +
            'колонки планов, «план · %» и строки планов Excel вместо своего ' +
            'пересчёта по полям пользователя. Нет поля — настройка выключена ' +
            '(считать по-старому) или планы не посчитались (журнал).',
        type: PlanPeriodDto,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => PlanPeriodDto)
    plans?: PlanPeriodDto;

    @ApiPropertyOptional({
        description:
            'Только у status partial: цифры хранилища показателей по дням ' +
            'на момент последней удачной дочитки (дата и время ISO 8601, ' +
            'UTC; событий или «Просрочено (задачи)» — что старше) — фронт подписывает «Данные на ЧЧ:ММ — обновляем…». null — ' +
            'цифры свежие, не хватает только колонок pending.',
        type: String,
        nullable: true,
        example: '2026-12-23T06:31:00.000Z',
    })
    @IsOptional()
    @IsISO8601()
    dataAsOf?: string | null;

    @ApiPropertyOptional({
        description:
            'Только у status partial: колонки (код показателя innerCode), ' +
            'которые ещё считаются в Битриксе («Просрочено (задачи)», «К ' +
            'исполнению»), — их число в data не показывать (на экране «…», ' +
            'а не ноль); в итоге они будут посчитаны. Пустой список — все ' +
            'колонки есть, предварительны только сами цифры.',
        enum: KPI_REPORT_PENDING_COLUMNS,
        isArray: true,
        example: ['tasks_overdue'],
    })
    @IsOptional()
    @IsArray()
    @IsIn(KPI_REPORT_PENDING_COLUMNS, { each: true })
    pending?: KpiReportPendingColumn[];

    @ApiPropertyOptional({
        description: 'Текст ошибки расчёта (status error).',
        type: String,
        example: 'Битрикс не вернул 3 из 40 команд (KPI-отчёт)…',
    })
    @IsOptional()
    @IsString()
    message?: string;
}
