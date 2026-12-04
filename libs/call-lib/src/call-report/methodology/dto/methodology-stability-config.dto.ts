import { ApiPropertyOptional } from '@nestjs/swagger';
import {
    CHECKPOINT_APPLICABILITY_MAX,
    CHECKPOINT_EXCLUDED_BY_MAX,
    type MethodologyApplicability,
    type MethodologyCheckpointStabilityFields,
} from '../methodology-stability.types';
import { MethodologyCheckpointFailDto } from './methodology-goal-config.dto';

/**
 * Swagger-описание полей устойчивости пункта в конфиге методики
 * (04.12.2026): взаимоисключение и применимость. Как и весь конфиг,
 * проверяется валидатором call-lib (parseMethodology) — class-validator
 * здесь не нужен. Класс пункта (methodology-config.dto) наследует поля
 * отсюда.
 */

/** Условия применимости пункта по статусам других пунктов. */
export class MethodologyApplicabilityDto implements MethodologyApplicability {
    @ApiPropertyOptional({
        description:
            'Пункт неприменим, пока «сделаны» не все перечисленные пункты: ' +
            'при невыполненном условии ответ модели «не сделано» становится ' +
            '«неприменимо». Пункты оценивает модель, каждый относится ко ' +
            `всем типам звонка этого пункта; от 1 до ${CHECKPOINT_APPLICABILITY_MAX} кодов без повторов.`,
        example: ['cold.goal.client_agreed'],
        type: [String],
        minItems: 1,
        maxItems: CHECKPOINT_APPLICABILITY_MAX,
    })
    onlyWhenDone?: string[];

    @ApiPropertyOptional({
        description:
            'Пункт неприменим, когда «сделан» хотя бы один из перечисленных ' +
            'пунктов: ответ модели «не сделано» становится «неприменимо». ' +
            'Код отсюда не может стоять в onlyWhenDone или requiredWhenDone ' +
            `этого же пункта; от 1 до ${CHECKPOINT_APPLICABILITY_MAX} кодов без повторов.`,
        example: ['deal.close.reach_users'],
        type: [String],
        minItems: 1,
        maxItems: CHECKPOINT_APPLICABILITY_MAX,
    })
    notWhenDone?: string[];

    @ApiPropertyOptional({
        description:
            'Пункт обязателен, когда «сделаны» все перечисленные пункты: ' +
            'ответ модели «неприменимо» становится «не сделано». Пункт о ' +
            'конце разговора при обрыве связи так не меняется. Один код ' +
            'может стоять и здесь, и в onlyWhenDone; от 1 до ' +
            `${CHECKPOINT_APPLICABILITY_MAX} кодов без повторов.`,
        example: ['cold.goal.client_agreed'],
        type: [String],
        minItems: 1,
        maxItems: CHECKPOINT_APPLICABILITY_MAX,
    })
    requiredWhenDone?: string[];
}

/** Формулировка «не сделано», взаимоисключение и применимость пункта. */
export class MethodologyCheckpointStabilityDto
    extends MethodologyCheckpointFailDto
    implements MethodologyCheckpointStabilityFields
{
    @ApiPropertyOptional({
        description:
            'Коды пунктов-ошибок (kind: error, оценивает модель), при которых ' +
            'этот пункт не может быть «сделан»: найдена хотя бы одна — пункт ' +
            '«не сделано» без цитаты, в итоге — код сработавшей ошибки. Каждая ' +
            'ошибка относится хотя бы к одному типу звонка пункта. Только у ' +
            'пункта-проверки без правила; от 1 до ' +
            `${CHECKPOINT_EXCLUDED_BY_MAX} кодов без повторов.`,
        example: ['deal.err.feedback_call'],
        type: [String],
        minItems: 1,
        maxItems: CHECKPOINT_EXCLUDED_BY_MAX,
    })
    excludedBy?: string[];

    @ApiPropertyOptional({
        description:
            'Применимость пункта, которую решает код по статусам других ' +
            'пунктов: граница «не сделано / неприменимо» там, где она ' +
            'однозначно следует из них. Хотя бы один список непуст. «Сделан» ' +
            'пункт не меняется никогда. Только у пункта-проверки без правила.',
        type: MethodologyApplicabilityDto,
        example: {
            onlyWhenDone: ['cold.goal.client_agreed'],
            requiredWhenDone: ['cold.goal.client_agreed'],
        },
    })
    applicable?: MethodologyApplicabilityDto;
}
