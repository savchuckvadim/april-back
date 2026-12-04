import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    CHECKPOINT_FAIL_MAX_LENGTH,
    GOAL_CAUSES_MAX,
    GOAL_LEVEL_TEXT_MAX_LENGTH,
    GOAL_LEVEL_TITLE_MAX_LENGTH,
    GOAL_LEVELS_MAX,
    GOAL_TITLE_MAX_LENGTH,
    GROUP_TITLE_MAX_LENGTH,
    type MethodologyCheckpointFailField,
    type MethodologyGoal,
    type MethodologyGoalCauses,
    type MethodologyGoalFields,
    type MethodologyGoalLevel,
} from '../methodology-goal.types';
import {
    CHECKPOINT_CODE_PATTERN,
    type Methodology,
} from '../methodology.types';

/**
 * Swagger-описание полей конфига для блока цели (03.12.2026): `fail` пункта,
 * `groupTitles` и `goals`. Как и весь конфиг, проверяется валидатором
 * call-lib (parseMethodology) — class-validator здесь не нужен. Классы
 * пункта и конфига (methodology-config.dto) наследуют поля отсюда.
 */

/** Формулировка «не сделано» пункта-проверки. */
export class MethodologyCheckpointFailDto
    implements MethodologyCheckpointFailField
{
    @ApiPropertyOptional({
        description:
            'Формулировка «не сделано» для пункта-проверки — текст прокола и ' +
            'причины в блоке цели; не задана — «Не выполнено: …» / «Не ' +
            'сделано: …» с формулировкой пункта. У пункта-ошибки запрещена: ' +
            'ошибку называет её формулировка (title).',
        example: 'Не выяснил рабочие задачи клиента',
        type: String,
        minLength: 1,
        maxLength: CHECKPOINT_FAIL_MAX_LENGTH,
    })
    fail?: string;
}

/** Уровень цели. */
export class MethodologyGoalLevelDto implements MethodologyGoalLevel {
    @ApiProperty({
        description:
            'Код уровня, уникальный внутри цели, — по шаблону кода группы: ' +
            'строчные латинские буквы, цифры, точка, подчёркивание, дефис, ' +
            'первым символом буква.',
        example: 'min',
        type: String,
        pattern: CHECKPOINT_CODE_PATTERN.source,
    })
    code: string;

    @ApiProperty({
        description: 'Название уровня для страницы звонка.',
        example: 'Цель-минимум',
        type: String,
        minLength: 1,
        maxLength: GOAL_LEVEL_TITLE_MAX_LENGTH,
    })
    title: string;

    @ApiPropertyOptional({
        description: 'Уровень словами клиента; необязательно.',
        example: 'Клиент согласился на демонстрацию с руководителем',
        type: String,
        minLength: 1,
        maxLength: GOAL_LEVEL_TEXT_MAX_LENGTH,
    })
    text?: string;

    @ApiProperty({
        description:
            'Код пункта, чей статус «выполнен» означает «уровень достигнут»: ' +
            'не ошибка, относится ко всем типам цели. У пункта-правила все ' +
            'условия — checkpoint_done, критерии уровня — пункты этих ' +
            'условий; у модельного пункта критерий — он сам.',
        example: 'pres.goal_min',
        type: String,
    })
    checkpoint: string;
}

/** Причины невыполнения критерия. */
export class MethodologyGoalCausesDto implements MethodologyGoalCauses {
    @ApiProperty({
        description:
            'Код пункта-критерия одного из уровней этой цели; у критерия — ' +
            'одна запись причин.',
        example: 'pres.demo_agreed',
        type: String,
    })
    criterion: string;

    @ApiProperty({
        description:
            'Пункты-причины от первопричины (самая ранняя — первой), без ' +
            `повторов, от 1 до ${GOAL_CAUSES_MAX}: существующие пункты, ` +
            'каждый относится хотя бы к одному типу цели, не сам критерий.',
        example: ['pres.needs', 'pres.price_early'],
        type: [String],
        minItems: 1,
        maxItems: GOAL_CAUSES_MAX,
    })
    checkpoints: string[];
}

/** Цель звонков одного или нескольких типов. */
export class MethodologyGoalDto implements MethodologyGoal {
    @ApiProperty({
        description:
            'Типы звонков цели — непустой список из типов методики; у типа ' +
            'не больше одной цели.',
        example: ['presentation'],
        type: [String],
    })
    types: Methodology['types'];

    @ApiProperty({
        description: 'Заголовок блока цели на странице звонка.',
        example: 'Цель презентации',
        type: String,
        minLength: 1,
        maxLength: GOAL_TITLE_MAX_LENGTH,
    })
    title: string;

    @ApiProperty({
        description: `Уровни от старшего к младшему, от 1 до ${GOAL_LEVELS_MAX}.`,
        type: [MethodologyGoalLevelDto],
        minItems: 1,
        maxItems: GOAL_LEVELS_MAX,
    })
    levels: MethodologyGoalLevelDto[];

    @ApiPropertyOptional({
        description:
            '«За счёт чего»: причины невыполнения критериев. Критерий о ' +
            'менеджере без записи здесь сам считается ошибкой менеджера.',
        type: [MethodologyGoalCausesDto],
    })
    causes?: MethodologyGoalCausesDto[];
}

/** Названия групп и цели — поля верхнего уровня конфига. */
export class MethodologyGoalFieldsDto implements MethodologyGoalFields {
    @ApiPropertyOptional({
        description:
            'Названия групп пунктов для страницы звонка: код группы (есть ' +
            `хотя бы у одного пункта) → название от 1 до ${GROUP_TITLE_MAX_LENGTH} знаков.`,
        type: 'object',
        additionalProperties: { type: 'string' },
        example: { needs: 'Потребности', demo: 'Демонстрация' },
    })
    groupTitles?: Record<string, string>;

    @ApiPropertyOptional({
        description:
            'Цели по типам звонков: блок «от цели» на странице звонка считает ' +
            'код по статусам пунктов, модель ничего нового не спрашивают. Не ' +
            'задано — блока цели нет, разбор прежний.',
        type: [MethodologyGoalDto],
    })
    goals?: MethodologyGoalDto[];
}
