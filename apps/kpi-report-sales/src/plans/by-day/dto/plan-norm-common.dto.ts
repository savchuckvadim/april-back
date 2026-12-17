import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsInt,
    IsOptional,
    IsPositive,
    Max,
} from 'class-validator';
import {
    PLAN_INT_MAX,
    PLAN_NORM_ADD_USERS_MAX,
} from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import { uniqueItems } from './plan-days-common.dto';
import { PlanNormVersionRequestDto } from './plan-norm-version.dto';
import { PlanNormDto } from './plan-norms.dto';

/** Одна норма для всех с даты и исключения — сотрудники, кому оставить свою. */
export class PlanNormApplyCommonRequestDto extends PlanNormVersionRequestDto {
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
}

/** Кого заменит общая норма показателя с даты (без записи). */
export class PlanNormApplyCommonPreviewRequestDto extends PickType(
    PlanNormVersionRequestDto,
    ['domain', 'requesterUserId', 'code', 'validFrom'] as const,
) {}

export class PlanNormApplyCommonResponseDto {
    @ApiProperty({
        description: 'Созданная версия нормы «для всех».',
        type: PlanNormDto,
    })
    common: PlanNormDto;

    @ApiProperty({
        description:
            'Созданные личные версии-исключения — по одной на сотрудника из ' +
            'keepUserIds, в порядке списка (без повторов); нет исключений — ' +
            'пусто.',
        type: [PlanNormDto],
    })
    kept: PlanNormDto[];

    @ApiProperty({
        description:
            'Поставлено ли в очередь зеркало плана по нормам в поля ' +
            'пользователя — один раз на всё применение (норма начинается не ' +
            'позже конца текущего года); false — не нужно или постановка не ' +
            'удалась (догонит ночное зеркало).',
        type: Boolean,
        example: true,
    })
    mirrorQueued: boolean;
}

export class PlanNormApplyCommonPreviewResponseDto {
    @ApiProperty({
        description: 'Дата начала общей нормы из запроса (YYYY-MM-DD).',
        type: String,
        example: '2026-12-01',
    })
    validFrom: string;

    @ApiProperty({
        description:
            'Чьи личные нормы общая заменит с этой даты — сотрудники ' +
            'отделов продаж в периметре: версия, которая действовала бы у ' +
            'сотрудника в эту дату (своя личная, начавшаяся раньше даты ' +
            'общей), с состоянием на сегодня. По возрастанию Bitrix ID. ' +
            'Личная с той же датой остаётся сама и сюда не попадает.',
        type: [PlanNormDto],
    })
    replaced: PlanNormDto[];

    @ApiProperty({
        description:
            'Скольких ещё личных норм общая коснётся — у сотрудников не из ' +
            'отделов продаж (уволенные, из других отделов) или вне ' +
            'периметра: их нет на экране, исключением их не оставить.',
        type: Number,
        minimum: 0,
        example: 3,
    })
    othersReplaced: number;
}
