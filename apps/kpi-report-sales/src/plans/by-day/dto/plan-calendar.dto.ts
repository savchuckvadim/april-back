import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsIn,
    IsInt,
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
    PLAN_DAY_REASONS,
    PLAN_INT_MAX,
    PLAN_PERIOD_MAX_USERS,
    type PlanDayReason,
} from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import { PlanDayMarkDto, PlanOverrideDto } from './plan-day-marks.dto';
import {
    PLAN_MONTH_PATTERN,
    PlanEditorRequestDto,
    trimValue,
} from './plan-days-common.dto';

export class PlanCalendarRequestDto extends PlanEditorRequestDto {
    @ApiProperty({
        description:
            'Месяц календаря (YYYY-MM, местное время портала) — один месяц за ' +
            'запрос; с сотрудниками и показателями — не больше 150 тыс. ячеек ' +
            '«сотрудник × день × показатель», иначе 400.',
        type: String,
        example: '2026-12',
    })
    @Transform(trimValue)
    @IsString()
    @Matches(PLAN_MONTH_PATTERN, { message: MESSAGES.monthFormat })
    month: string;

    @ApiProperty({
        description:
            'Bitrix ID сотрудников (строки календаря), каждый до 2 147 483 647.',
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

    @ApiPropertyOptional({
        description:
            'Коды показателей рассчитанного плана; не переданы — весь каталог.',
        enum: PLAN_INDICATOR_CODE_LIST,
        isArray: true,
        example: ['calls_done'],
    })
    @IsOptional()
    @IsArray()
    @IsIn(PLAN_INDICATOR_CODE_LIST, { each: true })
    codes?: PlanIndicatorCode[];
}

/** День месяца: рабочий ли по графику портала. */
export class PlanCalendarDayDto {
    @ApiProperty({
        description: 'День (YYYY-MM-DD).',
        type: String,
        example: '2026-12-11',
    })
    day: string;

    @ApiProperty({
        description:
            'Рабочий день по графику портала (выходные и праздники — false, план 0).',
        type: Boolean,
        example: true,
    })
    working: boolean;
}

/** Рассчитанный план показателя по дням месяца. */
export class PlanCalendarCodeDto {
    @ApiProperty({
        description: 'Код показателя.',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'calls_done',
    })
    code: PlanIndicatorCode;

    @ApiProperty({
        description:
            'План за месяц (сумма дней, без округления); null — план не задан.',
        type: Number,
        nullable: true,
        example: 100,
    })
    plan: number | null;

    @ApiProperty({
        description:
            'План каждого дня месяца по порядку days ответа; null — на день ' +
            'нет ни нормы, ни правки.',
        type: [Number],
        nullable: true,
        example: [4.761905, 0, 0, 4.761905],
    })
    days: (number | null)[];
}

/** Строка календаря: отметки дней, правки и рассчитанный план. */
export class PlanCalendarUserDto {
    @ApiProperty({
        description: 'Bitrix ID сотрудника.',
        type: Number,
        example: 25,
    })
    userId: number;

    @ApiProperty({
        description: 'Отмеченные дни (нет строки — был весь день).',
        type: [PlanDayMarkDto],
    })
    marks: PlanDayMarkDto[];

    @ApiProperty({
        description: 'Правки чисел на даты месяца.',
        type: [PlanOverrideDto],
    })
    overrides: PlanOverrideDto[];

    @ApiProperty({
        description: 'Рассчитанный план по показателям.',
        type: [PlanCalendarCodeDto],
    })
    plans: PlanCalendarCodeDto[];
}

/** Причина отметки дня с названием. */
export class PlanDayReasonOptionDto {
    @ApiProperty({
        description: 'Код причины.',
        enum: PLAN_DAY_REASONS,
        example: 'sick',
    })
    code: PlanDayReason;

    @ApiProperty({
        description: 'Название для показа.',
        type: String,
        example: 'Болел',
    })
    name: string;
}

export class PlanCalendarResponseDto {
    @ApiProperty({
        description: 'Включены ли планы по дням; false — остальные поля пусты.',
        type: Boolean,
        example: true,
    })
    enabled: boolean;

    @ApiProperty({
        description: 'Месяц (YYYY-MM).',
        type: String,
        example: '2026-12',
    })
    month: string;

    @ApiProperty({
        description: 'Дни месяца по порядку с признаком рабочего дня.',
        type: [PlanCalendarDayDto],
    })
    days: PlanCalendarDayDto[];

    @ApiProperty({
        description: 'Строки сотрудников.',
        type: [PlanCalendarUserDto],
    })
    users: PlanCalendarUserDto[];

    @ApiProperty({
        description: 'Справочник причин отметки дня.',
        type: [PlanDayReasonOptionDto],
    })
    reasons: PlanDayReasonOptionDto[];
}
