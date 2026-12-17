import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    IsIn,
    IsISO8601,
    IsNumber,
    IsString,
    Matches,
    Max,
    Min,
} from 'class-validator';
import {
    PLAN_INDICATOR_CODE_LIST,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import {
    PLAN_NORM_PERIOD_UNITS,
    PLAN_NORM_VALUE_MAX,
    PLAN_VALUE_DECIMALS,
    type PlanNormPeriodUnit,
} from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import {
    PLAN_DAY_PATTERN,
    PlanEditorRequestDto,
    trimValue,
} from './plan-days-common.dto';

/**
 * Проверки даты начала версии нормы (YYYY-MM-DD, годы 2000–2100, такая
 * дата есть) — у добавления нормы и одной нормы для всех; тексты 400 —
 * по-русски.
 */
export const PlanNormValidFromChecks = (): PropertyDecorator =>
    applyDecorators(
        Transform(trimValue),
        IsString(),
        Matches(PLAN_DAY_PATTERN, { message: MESSAGES.normValidFromFormat }),
        IsISO8601({ strict: true }, { message: MESSAGES.normValidFromMissing }),
    );

/**
 * Новая версия нормы — показатель, срок, значение и дата начала: общее у
 * добавления нормы (norms/add) и одной нормы для всех с исключениями
 * (norms/apply-common).
 */
export class PlanNormVersionRequestDto extends PlanEditorRequestDto {
    @ApiProperty({
        description: 'Код планового показателя.',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'calls_done',
    })
    @IsIn(PLAN_INDICATOR_CODE_LIST)
    code: PlanIndicatorCode;

    @ApiProperty({
        description: 'Срок нормы (на какой период задано значение).',
        enum: PLAN_NORM_PERIOD_UNITS,
        example: 'week',
    })
    @IsString()
    @IsIn(PLAN_NORM_PERIOD_UNITS)
    periodUnit: PlanNormPeriodUnit;

    @ApiProperty({
        description:
            'Значение нормы на срок: от 0 до 2 147 483 647 (потолок ' +
            'integer-поля плана пользователя, куда норму пишет зеркало), ' +
            'до двух знаков после точки.',
        type: Number,
        minimum: 0,
        maximum: PLAN_NORM_VALUE_MAX,
        example: 120,
    })
    @IsNumber(
        {
            allowNaN: false,
            allowInfinity: false,
            maxDecimalPlaces: PLAN_VALUE_DECIMALS,
        },
        { message: MESSAGES.normValueNumber },
    )
    @Min(0, { message: MESSAGES.normValueMin })
    @Max(PLAN_NORM_VALUE_MAX, { message: MESSAGES.normValueMax })
    value: number;

    @ApiProperty({
        description:
            'С какого дня действует новая версия (YYYY-MM-DD). Прошлая дата ' +
            'допустима: план прошлых дней пересчитается (правка задним ' +
            'числом).',
        type: String,
        example: '2026-12-01',
    })
    @PlanNormValidFromChecks()
    validFrom: string;
}
