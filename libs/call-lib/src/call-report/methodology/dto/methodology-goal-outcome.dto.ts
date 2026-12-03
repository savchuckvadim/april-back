import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsArray,
    IsBoolean,
    IsInt,
    IsObject,
    IsOptional,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';
import type {
    MethodologyGoalCauseOutcome,
    MethodologyGoalCriterionOutcome,
    MethodologyGoalFailure,
    MethodologyGoalLevelOutcome,
    MethodologyGoalOutcome,
} from '../methodology-goal.types';
import type {
    CheckpointResult,
    MethodologyOutcome,
} from '../methodology-result.types';

/**
 * Раскладка «от цели» в итоге методики (03.12.2026): группа и бейдж пункта,
 * названия групп и блок цели. Общие классы для приёма разбора (event-sales,
 * whitelist не срезает поля) и предпросмотра методики (admin): итоги пункта
 * и методики наследуют поля отсюда.
 */

/** Критерий уровня цели. */
export class MethodologyGoalCriterionOutcomeDto
    implements MethodologyGoalCriterionOutcome
{
    @ApiProperty({
        description: 'Код пункта-критерия.',
        example: 'pres.demo_agreed',
        type: String,
    })
    @IsString()
    checkpoint: string;

    @ApiProperty({
        description:
            'Выполнен ли критерий: true — «выполнен» при известном вердикте; ' +
            'false — «пропущен» при известном вердикте; null — не определить: ' +
            'вердикт неизвестен (спорно, не проверен, зависит от спорного), ' +
            '«не применимо» или итога пункта нет.',
        example: false,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    met: boolean | null;
}

/** Уровень цели в итоге. */
export class MethodologyGoalLevelOutcomeDto
    implements MethodologyGoalLevelOutcome
{
    @ApiProperty({ description: 'Код уровня.', example: 'min', type: String })
    @IsString()
    code: string;

    @ApiProperty({
        description: 'Название уровня.',
        example: 'Цель-минимум',
        type: String,
    })
    @IsString()
    title: string;

    @ApiPropertyOptional({
        description: 'Уровень словами клиента; нет в конфиге — поля нет.',
        example: 'Клиент согласился на демонстрацию',
        type: String,
    })
    @IsOptional()
    @IsString()
    text?: string;

    @ApiProperty({
        description:
            'Достигнут ли уровень по критериям: есть невыполненный — false; ' +
            'иначе есть неизвестный — null; иначе true.',
        example: false,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    achieved: boolean | null;

    @ApiProperty({
        description: 'Критерии уровня по порядку.',
        type: [MethodologyGoalCriterionOutcomeDto],
    })
    @Type(() => MethodologyGoalCriterionOutcomeDto)
    @IsArray()
    @ValidateNested({ each: true })
    criteria: MethodologyGoalCriterionOutcomeDto[];

    @ApiProperty({
        description: 'Сколько критериев выполнено.',
        example: 1,
        type: Number,
        minimum: 0,
    })
    @IsInt()
    @Min(0)
    met: number;

    @ApiProperty({
        description: 'Сколько критериев всего.',
        example: 2,
        type: Number,
        minimum: 0,
    })
    @IsInt()
    @Min(0)
    total: number;
}

/** Сработавшая причина главного прокола. */
export class MethodologyGoalCauseOutcomeDto
    implements MethodologyGoalCauseOutcome
{
    @ApiProperty({
        description: 'Код пункта-причины.',
        example: 'pres.needs',
        type: String,
    })
    @IsString()
    checkpoint: string;

    @ApiProperty({
        description:
            'Причина словами: у ошибки — её формулировка, у проверки — `fail` ' +
            'или «Не сделано: …».',
        example: 'Не выяснил рабочие задачи клиента',
        type: String,
    })
    @IsString()
    text: string;
}

/** Главный прокол цели. */
export class MethodologyGoalFailureDto implements MethodologyGoalFailure {
    @ApiProperty({
        description: 'Код уровня, к которому относится прокол.',
        example: 'min',
        type: String,
    })
    @IsString()
    level: string;

    @ApiProperty({
        description: 'Код пункта-критерия.',
        example: 'pres.demo_agreed',
        type: String,
    })
    @IsString()
    criterion: string;

    @ApiProperty({
        description:
            'Формулировка прокола: `fail` критерия или «Не выполнено: …».',
        example: 'Не выполнено: Назначил демонстрацию',
        type: String,
    })
    @IsString()
    text: string;

    @ApiProperty({
        description:
            'Сработавшие причины по порядку конфига, первая — первопричина; ' +
            'может быть пусто.',
        type: [MethodologyGoalCauseOutcomeDto],
    })
    @Type(() => MethodologyGoalCauseOutcomeDto)
    @IsArray()
    @ValidateNested({ each: true })
    causes: MethodologyGoalCauseOutcomeDto[];

    @ApiProperty({
        description:
            'Ошибок менеджера по методике не найдено («обстоятельства ' +
            'клиента»): причин не сработало и критерий — не собственная ' +
            'ошибка менеджера.',
        example: false,
        type: Boolean,
    })
    @IsBoolean()
    circumstances: boolean;
}

/** Блок цели в итоге методики. */
export class MethodologyGoalOutcomeDto implements MethodologyGoalOutcome {
    @ApiProperty({
        description: 'Заголовок блока цели.',
        example: 'Цель презентации',
        type: String,
    })
    @IsString()
    title: string;

    @ApiProperty({
        description:
            'Код старшего достигнутого уровня; null — ни один не достигнут ' +
            'или не определить.',
        example: 'min',
        type: String,
        nullable: true,
    })
    @IsOptional()
    @IsString()
    achieved: string | null;

    @ApiProperty({
        description: 'Уровни от старшего к младшему.',
        type: [MethodologyGoalLevelOutcomeDto],
    })
    @Type(() => MethodologyGoalLevelOutcomeDto)
    @IsArray()
    @ValidateNested({ each: true })
    levels: MethodologyGoalLevelOutcomeDto[];

    @ApiProperty({
        description:
            'Главный прокол; null — старший уровень достигнут или ни один ' +
            'уровень не провален наверняка.',
        type: MethodologyGoalFailureDto,
        nullable: true,
    })
    @IsOptional()
    @Type(() => MethodologyGoalFailureDto)
    @ValidateNested()
    mainFailure: MethodologyGoalFailureDto | null;
}

/** Группа и бейдж пункта в итоге — база классов итога пункта. */
export class MethodologyCheckpointLayoutDto
    implements Pick<CheckpointResult, 'group' | 'badge'>
{
    @ApiPropertyOptional({
        description:
            'Код группы пункта; есть только у пункта с группой и только у ' +
            'методики с заведёнными целями или названиями групп.',
        example: 'needs',
        type: String,
    })
    @IsOptional()
    @IsString()
    group?: string;

    @ApiPropertyOptional({
        description:
            'Короткое название пункта (бейдж из конфига); есть на тех же ' +
            'условиях, что group.',
        example: 'Потребности подтверждены',
        type: String,
    })
    @IsOptional()
    @IsString()
    badge?: string;
}

/** Названия групп и блок цели в итоге — база классов итога методики. */
export class MethodologyOutcomeLayoutDto
    implements Pick<MethodologyOutcome, 'groupTitles' | 'goal'>
{
    @ApiPropertyOptional({
        description:
            'Названия групп, чьи пункты вошли в итог: код группы → название; ' +
            'нет названий — поля нет.',
        type: 'object',
        additionalProperties: { type: 'string' },
        example: { needs: 'Потребности' },
    })
    @IsOptional()
    @IsObject()
    groupTitles?: Record<string, string>;

    @ApiPropertyOptional({
        description:
            'Блок цели; есть, только когда у типа звонка в методике заведена цель.',
        type: MethodologyGoalOutcomeDto,
    })
    @IsOptional()
    @Type(() => MethodologyGoalOutcomeDto)
    @ValidateNested()
    goal?: MethodologyGoalOutcomeDto;
}
