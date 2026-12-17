import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsIn,
    IsInt,
    IsISO8601,
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    Matches,
    Max,
    Min,
    ValidateIf,
} from 'class-validator';
import {
    PLAN_INDICATOR_CODE_LIST,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import {
    PLAN_INT_MAX,
    PLAN_NORM_ADD_USERS_MAX,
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
    uniqueItems,
} from './plan-days-common.dto';
import { IsWithoutPlanNormUserId } from './plan-norm-targets.validator';
import { PlanNormDto } from './plan-norms.dto';

export class PlanNormAddRequestDto extends PlanEditorRequestDto {
    @ApiPropertyOptional({
        description:
            'Bitrix ID сотрудника для личной нормы (до 2 147 483 647). Не ' +
            'передан или null и нет userIds — норма «для всех». Вместе с ' +
            'userIds — 400.',
        type: Number,
        nullable: true,
        maximum: PLAN_INT_MAX,
        example: 25,
    })
    @IsOptional()
    @IsInt()
    @IsPositive()
    @Max(PLAN_INT_MAX)
    userId?: number | null;

    @ApiPropertyOptional({
        description:
            'Bitrix ID сотрудников для личных норм одним добавлением: каждому ' +
            'своя версия с теми же показателем, сроком, значением и датой — ' +
            'все одной транзакцией (все или ни одной). От 1 до 500, каждый ' +
            'от 1 до 2 147 483 647; повторы схлопываются. Взаимоисключающе с ' +
            'userId (оба — 400). Хоть один вне периметра того, кто правит, — ' +
            '403 на всё добавление, ничего не создаётся. Не передан — ' +
            'смотрится userId.',
        type: [Number],
        minItems: 1,
        maxItems: PLAN_NORM_ADD_USERS_MAX,
        example: [25, 31],
    })
    @Transform(uniqueItems)
    // Не передан — «не передан»; null — ошибка (поле новое, null у
    // клиентов не бывает): иначе null молча стал бы нормой «для всех».
    @ValidateIf((dto: PlanNormAddRequestDto) => dto.userIds !== undefined)
    @IsWithoutPlanNormUserId()
    @IsArray({ message: MESSAGES.normUserIdsList })
    @ArrayMinSize(1, { message: MESSAGES.normUserIdsEmpty })
    @ArrayMaxSize(PLAN_NORM_ADD_USERS_MAX, {
        message: MESSAGES.normUserIdsMax,
    })
    @IsInt({ each: true, message: MESSAGES.normUserIdsList })
    @IsPositive({ each: true, message: MESSAGES.normUserIdsList })
    @Max(PLAN_INT_MAX, { each: true, message: MESSAGES.normUserIdsList })
    userIds?: number[];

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
    @Transform(trimValue)
    @IsString()
    @Matches(PLAN_DAY_PATTERN, { message: MESSAGES.normValidFromFormat })
    @IsISO8601({ strict: true }, { message: MESSAGES.normValidFromMissing })
    validFrom: string;
}

export class PlanNormAddResponseDto {
    @ApiProperty({
        description:
            'Созданная версия нормы; при списке сотрудников — первая из norms ' +
            '(для совместимости со старым фронтом).',
        type: PlanNormDto,
    })
    norm: PlanNormDto;

    @ApiProperty({
        description:
            'Все созданные версии нормы: по одной на сотрудника из userIds в ' +
            'порядке списка (без повторов); при одном сотруднике или норме ' +
            '«для всех» — одна.',
        type: [PlanNormDto],
    })
    norms: PlanNormDto[];

    @ApiProperty({
        description:
            'Поставлено ли в очередь зеркало плана по нормам в поля ' +
            'пользователя (план текущего месяца, квартала или года; норма ' +
            'начинается не позже конца текущего года) — один раз на всё ' +
            'добавление; false — не нужно или постановка не удалась ' +
            '(причина в журнале, догонит ночное зеркало).',
        type: Boolean,
        example: true,
    })
    mirrorQueued: boolean;
}
