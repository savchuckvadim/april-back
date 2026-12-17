import {
    ApiProperty,
    ApiPropertyOptional,
    IntersectionType,
    PickType,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsInt,
    IsOptional,
    IsPositive,
    IsUUID,
    Max,
} from 'class-validator';
import {
    PLAN_INT_MAX,
    PLAN_NORM_ADD_USERS_MAX,
} from '../constants/plan-days.const';
import { PLAN_COMMON_NORM_IDS_MAX } from '../constants/plan-norm-common.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import { uniqueItems } from './plan-days-common.dto';
import { IsPlanCommonNormDay } from './plan-norm-common.validator';
import {
    PlanNormValidFromChecks,
    PlanNormVersionRequestDto,
} from './plan-norm-version.dto';

/** Пример id версии нормы для Swagger. */
const NORM_ID_EXAMPLE = '0b9f6c1e-3f7a-4c1d-9a55-1d2c3b4a5e6f';

/** Кого заменит общая норма показателя с даты (без записи). */
export class PlanNormApplyCommonPreviewRequestDto extends PickType(
    PlanNormVersionRequestDto,
    ['domain', 'requesterUserId', 'code'] as const,
) {
    @ApiProperty({
        description:
            'С какого дня действует общая норма (YYYY-MM-DD) — позже ' +
            '2000-01-01: с этой даты («всегда») действуют перенесённые из ' +
            'полей личные нормы, а при одной дате начала важнее личная, ' +
            'поэтому общая с «всегда» никого не заменила бы (400). Прошлая ' +
            'дата допустима: план прошлых дней пересчитается.',
        type: String,
        example: '2026-12-01',
    })
    @PlanNormValidFromChecks()
    @IsPlanCommonNormDay()
    validFrom: string;
}

/**
 * Одна норма для всех с даты, исключения — кому оставить свою, будущие
 * личные нормы к удалению и версии из предпросмотра — сверка «нормы не
 * изменились, пока человек смотрел».
 */
export class PlanNormApplyCommonRequestDto extends IntersectionType(
    PlanNormApplyCommonPreviewRequestDto,
    PickType(PlanNormVersionRequestDto, ['periodUnit', 'value'] as const),
) {
    @ApiPropertyOptional({
        description:
            'Кому оставить свою личную норму исключением: Bitrix ID ' +
            'сотрудников из предпросмотра (у них на дату validFrom ' +
            'действовала бы своя личная норма, начавшаяся раньше). Каждому ' +
            'создаётся личная версия с той же датой и тем же значением и ' +
            'сроком, что действовали у него в эту дату, — при одной дате ' +
            'личная важнее общей. Повторы схлопываются, до 500, каждый от 1 ' +
            'до 2 147 483 647. Вне периметра — 403; у кого заменять нечего ' +
            '(предпросмотр устарел) — 409; в обоих случаях ничего не ' +
            'создаётся. Не передан, null или пусто — исключений нет.',
        type: [Number],
        maxItems: PLAN_NORM_ADD_USERS_MAX,
        example: [31],
    })
    @Transform(uniqueItems)
    @IsOptional()
    @IsArray({ message: MESSAGES.normKeepUserIdsList })
    @ArrayMaxSize(PLAN_NORM_ADD_USERS_MAX, {
        message: MESSAGES.normKeepUserIdsMax,
    })
    @IsInt({ each: true, message: MESSAGES.normKeepUserIdsList })
    @IsPositive({ each: true, message: MESSAGES.normKeepUserIdsList })
    @Max(PLAN_INT_MAX, { each: true, message: MESSAGES.normKeepUserIdsList })
    keepUserIds?: number[] | null;

    @ApiProperty({
        description:
            'id версий из replaced предпросмотра — чьи личные нормы человек ' +
            'видел заменёнными. Сервер пересчитывает их в той же транзакции, ' +
            'что запись: набор другой (появилась или удалена личная норма, ' +
            'сменилось значение — у новой версии новый id) — 409 «нормы ' +
            'изменились», ничего не записано. Так исключение получает ' +
            'ровно то значение, что было в предпросмотре. Порядок не важен, ' +
            'повторы схлопываются; пусто — заменять было некого.',
        type: [String],
        maxItems: PLAN_COMMON_NORM_IDS_MAX,
        example: [NORM_ID_EXAMPLE],
    })
    @Transform(uniqueItems)
    @IsArray({ message: MESSAGES.commonNormPreviewIds })
    @ArrayMaxSize(PLAN_COMMON_NORM_IDS_MAX, {
        message: MESSAGES.commonNormPreviewIdsMax,
    })
    @IsUUID('all', { each: true, message: MESSAGES.commonNormPreviewIds })
    expectedReplacedIds: string[];

    @ApiProperty({
        description:
            'id версий из staysPersonal предпросмотра — у кого после общей ' +
            'останется своя личная норма (с той же или более поздней ' +
            'датой). Сверяется так же, как expectedReplacedIds: набор ' +
            'другой — 409, ничего не записано. Пусто — таких не было.',
        type: [String],
        maxItems: PLAN_COMMON_NORM_IDS_MAX,
        example: [],
    })
    @Transform(uniqueItems)
    @IsArray({ message: MESSAGES.commonNormPreviewIds })
    @ArrayMaxSize(PLAN_COMMON_NORM_IDS_MAX, {
        message: MESSAGES.commonNormPreviewIdsMax,
    })
    @IsUUID('all', { each: true, message: MESSAGES.commonNormPreviewIds })
    expectedStaysIds: string[];

    @ApiPropertyOptional({
        description:
            'Будущие личные нормы из staysPersonal, которые удалить в той ' +
            'же транзакции, — чтобы с их даты у сотрудника действовала общая. ' +
            'Только будущие (ещё не начались) и только из staysPersonal: ' +
            'иначе 409; сотрудник вне периметра — 403; в обоих случаях ' +
            'ничего не записано. Повторы схлопываются; не передан, null или ' +
            'пусто — ничего не удаляется.',
        type: [String],
        maxItems: PLAN_COMMON_NORM_IDS_MAX,
        example: [NORM_ID_EXAMPLE],
    })
    @Transform(uniqueItems)
    @IsOptional()
    @IsArray({ message: MESSAGES.commonNormDeleteIds })
    @ArrayMaxSize(PLAN_COMMON_NORM_IDS_MAX, {
        message: MESSAGES.commonNormDeleteIdsMax,
    })
    @IsUUID('all', { each: true, message: MESSAGES.commonNormDeleteIds })
    deleteFutureIds?: string[] | null;
}
