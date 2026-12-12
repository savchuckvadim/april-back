import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsIn,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Matches,
    Max,
    Min,
} from 'class-validator';
import {
    KPI_DIGEST_TASK_METRICS,
    KPI_DIGEST_TASK_PARTS,
    KPI_DIGEST_TASKS_PAGE_SIZE_DEFAULT,
    KPI_DIGEST_TASKS_PAGE_SIZE_MAX,
    type KpiDigestTaskMetric,
    type KpiDigestTaskPart,
} from '../constants/digest-tasks.const';
import { KpiDigestTaskRowDto } from './digest-task-row.dto';

/** Список задач за числом дайджеста (POST kpi-report/digest/tasks). */
export class KpiDigestTasksListRequestDto {
    @ApiProperty({
        description:
            'Домен портала Битрикс24, по которому PBXService выдаёт инстанс API.',
        type: String,
        example: 'example.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description: 'День дайджеста в формате YYYY-MM-DD (дата портала).',
        type: String,
        example: '2026-12-11',
    })
    @IsString()
    @Matches(/^\d{4}-\d{2}-\d{2}$/, {
        message: 'date: ожидается YYYY-MM-DD',
    })
    date: string;

    @ApiProperty({
        description:
            'ID сотрудника Битрикса — ответственного задач (строка дайджеста).',
        type: Number,
        minimum: 1,
        example: 42,
    })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    userId: number;

    @ApiProperty({
        description:
            'Колонка, за которой открыт список: morning — «С утра», ever — ' +
            '«Хоть раз за день», now — «Сейчас на день», closed — «Закрыто за ' +
            'день».',
        type: String,
        enum: KPI_DIGEST_TASK_METRICS,
        example: 'ever',
    })
    @IsString()
    @IsIn(KPI_DIGEST_TASK_METRICS)
    metric: KpiDigestTaskMetric;

    @ApiPropertyOptional({
        description:
            'Разбивка колонки `<колонка>:<часть>` — список только её задач ' +
            '(например ever:addedCreated — созданные после начала рабочего ' +
            'дня, closed:overdue — закрытые старые просроченные). Должна ' +
            'относиться к metric, иначе 400. Не задана — вся колонка.',
        type: String,
        enum: KPI_DIGEST_TASK_PARTS,
        example: 'ever:addedCreated',
    })
    @IsOptional()
    @IsString()
    @IsIn(KPI_DIGEST_TASK_PARTS)
    part?: KpiDigestTaskPart;

    @ApiPropertyOptional({
        description: 'Номер страницы, с 1.',
        type: Number,
        minimum: 1,
        default: 1,
        example: 1,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page?: number;

    @ApiPropertyOptional({
        description: `Строк на странице, не больше ${KPI_DIGEST_TASKS_PAGE_SIZE_MAX}.`,
        type: Number,
        minimum: 1,
        maximum: KPI_DIGEST_TASKS_PAGE_SIZE_MAX,
        default: KPI_DIGEST_TASKS_PAGE_SIZE_DEFAULT,
        example: KPI_DIGEST_TASKS_PAGE_SIZE_DEFAULT,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(KPI_DIGEST_TASKS_PAGE_SIZE_MAX)
    pageSize?: number;
}

/** Страница списка задач за числом. */
export class KpiDigestTasksListResponseDto {
    @ApiProperty({
        description:
            'Задачи страницы — по текущему сроку (без срока — в конце).',
        type: [KpiDigestTaskRowDto],
    })
    rows: KpiDigestTaskRowDto[];

    @ApiProperty({
        description:
            'Всего задач за числом (колонка и разбивка) — для страниц.',
        type: Number,
        example: 127,
    })
    total: number;

    @ApiProperty({
        description: 'Номер страницы, с 1.',
        type: Number,
        example: 1,
    })
    page: number;

    @ApiProperty({
        description: 'Строк на странице.',
        type: Number,
        example: 50,
    })
    pageSize: number;

    @ApiProperty({
        description: 'Когда посчитаны задачи сотрудника за день, ISO.',
        type: String,
        example: '2026-12-11T15:02:11.000Z',
    })
    computedAt: string;

    @ApiProperty({
        description:
            'Начало рабочего дня по графику портала (граница «С утра»), ISO.',
        type: String,
        example: '2026-12-11T06:00:00.000Z',
    })
    dayStart: string;

    @ApiProperty({
        description:
            '«С утра» определено: подсчёт не раньше начала рабочего дня ' +
            '(сегодня до его начала — false, список «С утра» пуст).',
        type: Boolean,
        example: true,
    })
    morningKnown: boolean;

    @ApiProperty({
        description:
            'История или выгрузка задач обрезаны предохранителем — «С утра» ' +
            'и «Хоть раз за день» могут быть неполными.',
        type: Boolean,
        example: false,
    })
    truncated: boolean;
}
