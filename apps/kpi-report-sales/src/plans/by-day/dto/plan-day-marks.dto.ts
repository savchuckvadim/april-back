import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    IsIn,
    IsInt,
    IsISO8601,
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    Matches,
    Max,
    MaxLength,
    Min,
} from 'class-validator';
import {
    PLAN_INDICATOR_CODE_LIST,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import {
    PLAN_DAY_REASONS,
    PLAN_DAY_SHARES,
    PLAN_DAY_TEXT_LIMITS,
    PLAN_INT_MAX,
    PLAN_VALUE_DECIMALS,
    PLAN_VALUE_MAX,
    type PlanDayReason,
    type PlanDayShare,
} from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import {
    PLAN_DAY_PATTERN,
    PlanEditorRequestDto,
    trimValue,
} from './plan-days-common.dto';

/** Сотрудник и день правки. */
class PlanUserDayRequestDto extends PlanEditorRequestDto {
    @ApiProperty({
        description: 'Bitrix ID сотрудника (до 2 147 483 647).',
        type: Number,
        maximum: PLAN_INT_MAX,
        example: 25,
    })
    @IsInt()
    @IsPositive()
    @Max(PLAN_INT_MAX)
    userId: number;

    @ApiProperty({
        description:
            'День (YYYY-MM-DD, местный день портала). Прошлый день править ' +
            'можно: «14-го вспомнили, что 11-го болел» — обычная правка.',
        type: String,
        example: '2026-12-11',
    })
    @Transform(trimValue)
    @IsString()
    @Matches(PLAN_DAY_PATTERN, { message: MESSAGES.dayFormat })
    @IsISO8601({ strict: true }, { message: MESSAGES.dayMissing })
    day: string;
}

/** День сотрудника (строка kpi_plan_days). */
export class PlanDayMarkDto {
    @ApiProperty({
        description: 'Bitrix ID сотрудника.',
        type: Number,
        example: 25,
    })
    userId: number;

    @ApiProperty({
        description: 'День (YYYY-MM-DD).',
        type: String,
        example: '2026-12-11',
    })
    day: string;

    @ApiProperty({
        description: 'Доля рабочего дня: 1 — был, 0.5 — полдня, 0 — не было.',
        type: Number,
        enum: PLAN_DAY_SHARES,
        example: 0,
    })
    share: number;

    @ApiProperty({
        description:
            'Причина (код: sick, vacation, training, business_trip, day_off, other); null — не указана.',
        type: String,
        nullable: true,
        example: 'sick',
    })
    reason: string | null;

    @ApiProperty({
        description: 'Комментарий руководителя; null — нет.',
        type: String,
        nullable: true,
        example: 'Больничный',
    })
    comment: string | null;

    @ApiProperty({
        description: 'Bitrix ID того, кто поправил; null — не указан.',
        type: Number,
        nullable: true,
        example: 1,
    })
    updatedBy: number | null;

    @ApiProperty({
        description: 'Когда поправлено (ISO 8601).',
        type: String,
        nullable: true,
        example: '2026-12-14T08:00:00.000Z',
    })
    updatedAt: string | null;
}

export class PlanDaySaveRequestDto extends PlanUserDayRequestDto {
    @ApiProperty({
        description:
            'Доля рабочего дня: 1 — был, 0.5 — полдня, 0 — не было. Только ' +
            'эти три значения.',
        type: Number,
        enum: PLAN_DAY_SHARES,
        example: 0.5,
    })
    @IsNumber({}, { message: MESSAGES.dayShare })
    @IsIn(PLAN_DAY_SHARES, { message: MESSAGES.dayShare })
    share: PlanDayShare;

    @ApiPropertyOptional({
        description: 'Причина отметки; не передана — без причины.',
        enum: PLAN_DAY_REASONS,
        nullable: true,
        example: 'training',
    })
    @IsOptional()
    @IsString()
    @IsIn(PLAN_DAY_REASONS)
    reason?: PlanDayReason | null;

    @ApiPropertyOptional({
        description: `Комментарий (до ${PLAN_DAY_TEXT_LIMITS.dayComment} знаков).`,
        type: String,
        nullable: true,
        example: 'Полдня обучения',
    })
    @IsOptional()
    @IsString()
    @MaxLength(PLAN_DAY_TEXT_LIMITS.dayComment, {
        message: MESSAGES.dayComment,
    })
    comment?: string | null;
}

export class PlanDaySaveResponseDto {
    @ApiProperty({
        description: 'Сохранённый день сотрудника.',
        type: PlanDayMarkDto,
    })
    day: PlanDayMarkDto;

    @ApiProperty({
        description:
            'Зеркало в поля пользователя пишет план текущего периода только ' +
            'по нормам — отметки дней и правки числа его не меняют: всегда ' +
            'false.',
        type: Boolean,
        example: false,
    })
    mirrorQueued: boolean;
}

/** Правка плана одного показателя на дату (строка kpi_plan_overrides). */
export class PlanOverrideDto {
    @ApiProperty({
        description: 'Bitrix ID сотрудника.',
        type: Number,
        example: 25,
    })
    userId: number;

    @ApiProperty({
        description: 'День (YYYY-MM-DD).',
        type: String,
        example: '2026-12-11',
    })
    day: string;

    @ApiProperty({
        description: 'Код показателя.',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'calls_done',
    })
    code: PlanIndicatorCode;

    @ApiProperty({
        description: 'План показателя на этот день (важнее нормы и доли дня).',
        type: Number,
        example: 10,
    })
    value: number;

    @ApiProperty({
        description: 'Комментарий; null — нет.',
        type: String,
        nullable: true,
        example: 'Выездной день',
    })
    comment: string | null;

    @ApiProperty({
        description: 'Bitrix ID того, кто поправил; null — не указан.',
        type: Number,
        nullable: true,
        example: 1,
    })
    updatedBy: number | null;

    @ApiProperty({
        description: 'Когда поправлено (ISO 8601).',
        type: String,
        nullable: true,
        example: '2026-12-14T08:00:00.000Z',
    })
    updatedAt: string | null;
}

/** Сотрудник, день и показатель правки. */
export class PlanOverrideDeleteRequestDto extends PlanUserDayRequestDto {
    @ApiProperty({
        description: 'Код показателя.',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'calls_done',
    })
    @IsIn(PLAN_INDICATOR_CODE_LIST)
    code: PlanIndicatorCode;
}

export class PlanOverrideSaveRequestDto extends PlanOverrideDeleteRequestDto {
    @ApiProperty({
        description:
            'План показателя на этот день: от 0 (0 — плана на день нет, ' +
            'например выездной день).',
        type: Number,
        minimum: 0,
        maximum: PLAN_VALUE_MAX,
        example: 10,
    })
    @IsNumber(
        {
            allowNaN: false,
            allowInfinity: false,
            maxDecimalPlaces: PLAN_VALUE_DECIMALS,
        },
        { message: MESSAGES.overrideValueNumber },
    )
    @Min(0, { message: MESSAGES.overrideValueMin })
    @Max(PLAN_VALUE_MAX, { message: MESSAGES.overrideValueMax })
    value: number;

    @ApiPropertyOptional({
        description: `Комментарий (до ${PLAN_DAY_TEXT_LIMITS.overrideComment} знаков).`,
        type: String,
        nullable: true,
        example: 'Выездной день',
    })
    @IsOptional()
    @IsString()
    @MaxLength(PLAN_DAY_TEXT_LIMITS.overrideComment, {
        message: MESSAGES.overrideComment,
    })
    comment?: string | null;
}

export class PlanOverrideSaveResponseDto {
    @ApiProperty({ description: 'Сохранённая правка.', type: PlanOverrideDto })
    override: PlanOverrideDto;

    @ApiProperty({
        description:
            'Зеркало в поля пользователя пишет план текущего периода только ' +
            'по нормам — отметки дней и правки числа его не меняют: всегда ' +
            'false.',
        type: Boolean,
        example: false,
    })
    mirrorQueued: boolean;
}

export class PlanOverrideDeleteResponseDto {
    @ApiProperty({
        description: 'Правка была и снята; false — её не было.',
        type: Boolean,
        example: true,
    })
    removed: boolean;

    @ApiProperty({
        description:
            'Зеркало в поля пользователя пишет план текущего периода только ' +
            'по нормам — отметки дней и правки числа его не меняют: всегда ' +
            'false.',
        type: Boolean,
        example: false,
    })
    mirrorQueued: boolean;
}
