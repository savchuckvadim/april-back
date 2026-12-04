import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsIn,
    IsInt,
    IsOptional,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';
import type {
    CheckpointResult,
    MethodologyOutcome,
} from '../methodology-result.types';
import type { CheckpointVotes } from '../methodology-stability.types';
import {
    MethodologyCheckpointLayoutDto,
    MethodologyOutcomeLayoutDto,
} from './methodology-goal-outcome.dto';

/**
 * Поля устойчивости выводов в итоге методики (04.12.2026): взаимоисключение,
 * применимость и голосование. Общие классы для приёма разбора (event-sales,
 * whitelist не срезает поля) и предпросмотра методики (admin): итоги пункта
 * и методики наследуют их отсюда вместе с раскладкой «от цели».
 */

/** Голоса попыток прохода по статусам пункта. */
export class MethodologyCheckpointVotesDto implements CheckpointVotes {
    @ApiPropertyOptional({
        description: 'Сколько попыток ответили «выполнен».',
        example: 1,
        type: Number,
        minimum: 0,
    })
    @IsOptional()
    @IsInt()
    @Min(0)
    done?: number;

    @ApiPropertyOptional({
        description: 'Сколько попыток ответили «пропущен».',
        example: 2,
        type: Number,
        minimum: 0,
    })
    @IsOptional()
    @IsInt()
    @Min(0)
    missed?: number;

    @ApiPropertyOptional({
        description: 'Сколько попыток ответили «не применимо».',
        example: 1,
        type: Number,
        minimum: 0,
    })
    @IsOptional()
    @IsInt()
    @Min(0)
    not_applicable?: number;
}

/** Группа, бейдж и поля устойчивости пункта — база классов итога пункта. */
export class MethodologyCheckpointStabilityResultDto
    extends MethodologyCheckpointLayoutDto
    implements
        Pick<CheckpointResult, 'excludedBy' | 'gated' | 'unstable' | 'votes'>
{
    @ApiPropertyOptional({
        description:
            'Код пункта-ошибки, из-за которой пункт не засчитан ' +
            '(взаимоисключение): статус missed, цитаты нет. Нет — не исключён.',
        example: 'deal.err.feedback_call',
        type: String,
    })
    @IsOptional()
    @IsString()
    excludedBy?: string;

    @ApiPropertyOptional({
        description:
            'Статус «не сделано / неприменимо» поставлен условием ' +
            'применимости по статусам других пунктов, а не ответом модели. ' +
            'Нет — статус по ответу модели.',
        type: Boolean,
        enum: [true],
        example: true,
    })
    @IsOptional()
    @IsIn([true])
    gated?: true;

    @ApiPropertyOptional({
        description:
            'Ответы модели по пункту разошлись (голосование трёх попыток) — ' +
            'вердикта нет: пункт не засчитывается и не штрафует, как спорный; ' +
            'status — из первой попытки, вернувшей пункт. Нет — вердикт есть.',
        type: Boolean,
        enum: [true],
        example: true,
    })
    @IsOptional()
    @IsIn([true])
    unstable?: true;

    @ApiPropertyOptional({
        description:
            'Голоса попыток по статусам; есть, только когда голосовавшие ' +
            'попытки разошлись.',
        type: MethodologyCheckpointVotesDto,
        example: { done: 1, missed: 2 },
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => MethodologyCheckpointVotesDto)
    votes?: MethodologyCheckpointVotesDto;
}

/** Названия групп, блок цели и число неустойчивых пунктов — база классов итога методики. */
export class MethodologyOutcomeStabilityDto
    extends MethodologyOutcomeLayoutDto
    implements Pick<MethodologyOutcome, 'checkpointsUnstable'>
{
    @ApiPropertyOptional({
        description:
            'Сколько пунктов неустойчивы — ответы модели разошлись (любого ' +
            'вида); есть, только когда такие пункты есть.',
        example: 1,
        type: Number,
        minimum: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    checkpointsUnstable?: number;
}
