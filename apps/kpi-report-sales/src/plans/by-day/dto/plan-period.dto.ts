import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsISO8601,
    IsOptional,
    IsPositive,
    IsString,
    Matches,
    Max,
} from 'class-validator';
import {
    PLAN_INDICATOR_CODE_LIST,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import {
    PLAN_INT_MAX,
    PLAN_PERIOD_MAX_USERS,
} from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import type {
    PlanCodeValue,
    PlanDayValue,
    PlanPeriodResult,
    PlanUserValues,
} from '../domain/plan-days.types';
import {
    PLAN_DAY_PATTERN,
    PlanDomainRequestDto,
    trimValue,
} from './plan-days-common.dto';

/** План одного дня. */
export class PlanDayValueDto implements PlanDayValue {
    @ApiProperty({
        description: 'День (YYYY-MM-DD).',
        type: String,
        example: '2026-12-11',
    })
    day: string;

    @ApiProperty({
        description:
            'План дня без округления; 0 — нерабочий день или «не был»; null ' +
            '— на день нет ни нормы, ни правки.',
        type: Number,
        nullable: true,
        example: 4.761905,
    })
    plan: number | null;
}

/** План показателя сотрудника за период. */
export class PlanCodeValueDto implements PlanCodeValue {
    @ApiProperty({
        description: 'Код планового показателя.',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'calls_done',
    })
    code: PlanIndicatorCode;

    @ApiProperty({
        description:
            'План за период — сумма планов дней, без округления (шум ' +
            'плавающей точки срезан на 6-м знаке; округлять при показе). ' +
            'null — ни на один день периода нет нормы или правки (план не ' +
            'задан).',
        type: Number,
        nullable: true,
        example: 100,
    })
    plan: number | null;

    @ApiPropertyOptional({
        description: 'План каждого дня периода — только при запросе byDay.',
        type: [PlanDayValueDto],
    })
    days?: PlanDayValueDto[];
}

/** Планы сотрудника по показателям. */
export class PlanUserValuesDto implements PlanUserValues {
    @ApiProperty({
        description: 'Bitrix ID сотрудника.',
        type: Number,
        example: 25,
    })
    userId: number;

    @ApiProperty({
        description: 'Планы по запрошенным показателям.',
        type: [PlanCodeValueDto],
    })
    values: PlanCodeValueDto[];
}

/**
 * Готовые планы периода (поле `plans` ответа KPI-отчёта и ответ ручки
 * периода): фронт показывает колонки планов и «план · %» из этих чисел,
 * а не считает план сам.
 */
export class PlanPeriodDto implements PlanPeriodResult {
    @ApiProperty({
        description: 'Первый день периода (YYYY-MM-DD).',
        type: String,
        example: '2026-12-01',
    })
    from: string;

    @ApiProperty({
        description: 'Последний день периода включительно.',
        type: String,
        example: '2026-12-31',
    })
    to: string;

    @ApiProperty({
        description: 'Сотрудники периода с планами по показателям.',
        type: [PlanUserValuesDto],
    })
    users: PlanUserValuesDto[];
}

export class PlanPeriodRequestDto extends PlanDomainRequestDto {
    @ApiProperty({
        description: 'Bitrix ID сотрудников, каждый до 2 147 483 647.',
        type: [Number],
        example: [25, 31],
    })
    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(PLAN_PERIOD_MAX_USERS)
    @IsInt({ each: true })
    @IsPositive({ each: true })
    @Max(PLAN_INT_MAX, { each: true })
    userIds: number[];

    @ApiProperty({
        description: 'Первый день периода (YYYY-MM-DD, местный день портала).',
        type: String,
        example: '2026-12-01',
    })
    @Transform(trimValue)
    @IsString()
    @Matches(PLAN_DAY_PATTERN, { message: MESSAGES.periodFromFormat })
    @IsISO8601({ strict: true }, { message: MESSAGES.periodFromMissing })
    from: string;

    @ApiProperty({
        description: 'Последний день периода включительно (YYYY-MM-DD).',
        type: String,
        example: '2026-12-31',
    })
    @Transform(trimValue)
    @IsString()
    @Matches(PLAN_DAY_PATTERN, { message: MESSAGES.periodToFormat })
    @IsISO8601({ strict: true }, { message: MESSAGES.periodToMissing })
    to: string;

    @ApiPropertyOptional({
        description: 'Коды показателей; не переданы — весь каталог.',
        enum: PLAN_INDICATOR_CODE_LIST,
        isArray: true,
        example: ['calls_done', 'presentations_done'],
    })
    @IsOptional()
    @IsArray()
    @IsIn(PLAN_INDICATOR_CODE_LIST, { each: true })
    codes?: PlanIndicatorCode[];

    @ApiPropertyOptional({
        description:
            'Отдать и план каждого дня (дайджест — план на день, календарь). ' +
            'Период с разбивкой — не длиннее 400 дней.',
        type: Boolean,
        example: false,
    })
    @IsOptional()
    @IsBoolean()
    byDay?: boolean;
}

export class PlanPeriodResponseDto {
    @ApiProperty({
        description:
            'Включены ли на портале планы по дням. false — plans нет: план ' +
            'считается по полям пользователя, как раньше.',
        type: Boolean,
        example: true,
    })
    enabled: boolean;

    @ApiPropertyOptional({
        description: 'Планы периода (только при enabled).',
        type: PlanPeriodDto,
    })
    plans?: PlanPeriodDto;
}
