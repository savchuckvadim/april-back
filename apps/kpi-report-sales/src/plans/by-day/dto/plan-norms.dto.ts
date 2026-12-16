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
    IsUUID,
    Matches,
    Max,
    Min,
} from 'class-validator';
import {
    PLAN_INDICATOR_CODE_LIST,
    PLAN_UNITS,
    type PlanIndicatorCode,
    type PlanUnit,
} from '../../constants/plan-indicators.const';
import {
    PLAN_INT_MAX,
    PLAN_NORM_PERIOD_UNITS,
    PLAN_NORM_VALUE_MAX,
    PLAN_VALUE_DECIMALS,
    type PlanNormPeriodUnit,
} from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import {
    PLAN_NORM_STATUSES,
    type PlanNormStatus,
} from '../domain/plan-norm-status.util';
import {
    PLAN_DAY_PATTERN,
    PlanEditorRequestDto,
    trimValue,
} from './plan-days-common.dto';

/** Версия нормы плана (строка kpi_plan_norms). */
export class PlanNormDto {
    @ApiProperty({
        description:
            'Идентификатор версии нормы (UUID) — для удаления будущей.',
        type: String,
        example: '0b9f6c1e-3f7a-4c1d-9a55-1d2c3b4a5e6f',
    })
    id: string;

    @ApiProperty({
        description:
            'Bitrix ID сотрудника, чья это норма; null — норма «для всех» ' +
            '(действует, если начала действовать позже личной или личной ' +
            'нет; при одной дате начала важнее личная).',
        type: Number,
        nullable: true,
        example: 25,
    })
    userId: number | null;

    @ApiProperty({
        description: 'Код планового показателя (каталог планов).',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'presentations_done',
    })
    code: PlanIndicatorCode;

    @ApiProperty({
        description:
            'Срок нормы: day — на рабочий день как есть; week, month, ' +
            'quarter, year — значение делится на рабочие дни недели (пн–вс), ' +
            'месяца, квартала или года по графику портала.',
        enum: PLAN_NORM_PERIOD_UNITS,
        example: 'month',
    })
    periodUnit: PlanNormPeriodUnit;

    @ApiProperty({
        description: 'Значение нормы на срок (не меньше нуля, два знака).',
        type: Number,
        example: 40,
    })
    value: number;

    @ApiProperty({
        description:
            'С какого дня действует версия (YYYY-MM-DD, местный день ' +
            'портала); 2000-01-01 — «действует всегда» (перенос из полей ' +
            'пользователя).',
        type: String,
        example: '2026-12-01',
    })
    validFrom: string;

    @ApiProperty({
        description:
            'Состояние на сегодня портала: active — действует, superseded — ' +
            'заменена более поздней версией (история), future — ещё не ' +
            'началась (её можно удалить).',
        enum: PLAN_NORM_STATUSES,
        example: 'active',
    })
    status: PlanNormStatus;

    @ApiProperty({
        description:
            'Bitrix ID того, кто создал версию; null — не указан или перенос.',
        type: Number,
        nullable: true,
        example: 1,
    })
    createdBy: number | null;

    @ApiProperty({
        description: 'Когда версия создана (ISO 8601); null — неизвестно.',
        type: String,
        nullable: true,
        example: '2026-12-15T09:30:00.000Z',
    })
    createdAt: string | null;
}

/** Показатель каталога для экрана норм. */
export class PlanNormIndicatorDto {
    @ApiProperty({
        description: 'Код показателя.',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'sales_count',
    })
    code: PlanIndicatorCode;

    @ApiProperty({
        description: 'Название по умолчанию.',
        type: String,
        example: 'Продажи (шт)',
    })
    defaultName: string;

    @ApiProperty({
        description: 'Единица измерения для форматирования.',
        enum: PLAN_UNITS,
        example: 'count',
    })
    unit: PlanUnit;

    @ApiProperty({
        description:
            'План не зависит от отсутствий: доля дня («не был», «полдня») ' +
            'его не уменьшает (продажи, суммы, аванс).',
        type: Boolean,
        example: true,
    })
    absenceIndependent: boolean;
}

export class PlanNormsListResponseDto {
    @ApiProperty({
        description:
            'Включены ли на портале планы по дням (report_plans_by_day). ' +
            'Выключены — список пуст, планы ведутся в полях пользователя.',
        type: Boolean,
        example: true,
    })
    enabled: boolean;

    @ApiProperty({
        description: 'Сегодня по местному времени портала (YYYY-MM-DD).',
        type: String,
        example: '2026-12-15',
    })
    today: string;

    @ApiProperty({
        description:
            'Все версии норм портала (история): по показателю, адресату и ' +
            'дате начала.',
        type: [PlanNormDto],
    })
    norms: PlanNormDto[];

    @ApiProperty({
        description:
            'Каталог плановых показателей с пометкой «не зависит от отсутствий».',
        type: [PlanNormIndicatorDto],
    })
    catalog: PlanNormIndicatorDto[];
}

export class PlanNormAddRequestDto extends PlanEditorRequestDto {
    @ApiPropertyOptional({
        description:
            'Bitrix ID сотрудника для личной нормы (до 2 147 483 647); не ' +
            'передан или null — норма «для всех».',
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
    @ApiProperty({ description: 'Созданная версия нормы.', type: PlanNormDto })
    norm: PlanNormDto;

    @ApiProperty({
        description:
            'Поставлено ли в очередь зеркало плана по нормам в поля ' +
            'пользователя (план текущего месяца, квартала или года; норма ' +
            'начинается не позже конца текущего года); false — не нужно или ' +
            'постановка не удалась (причина в журнале, догонит ночное ' +
            'зеркало).',
        type: Boolean,
        example: true,
    })
    mirrorQueued: boolean;
}

export class PlanNormDeleteRequestDto extends PlanEditorRequestDto {
    @ApiProperty({
        description: 'Идентификатор будущей версии нормы.',
        type: String,
        example: '0b9f6c1e-3f7a-4c1d-9a55-1d2c3b4a5e6f',
    })
    @IsUUID()
    id: string;
}

export class PlanNormDeleteResponseDto {
    @ApiProperty({ description: 'Удалённая версия нормы.', type: PlanNormDto })
    norm: PlanNormDto;

    @ApiProperty({
        description:
            'Поставлено ли в очередь зеркало плана по нормам в поля ' +
            'пользователя (план текущего месяца, квартала или года; норма ' +
            'начинается не позже конца текущего года); false — не нужно или ' +
            'постановка не удалась (причина в журнале, догонит ночное ' +
            'зеркало).',
        type: Boolean,
        example: true,
    })
    mirrorQueued: boolean;
}
