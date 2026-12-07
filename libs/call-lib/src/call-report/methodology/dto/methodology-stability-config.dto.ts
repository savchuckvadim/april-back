import { ApiPropertyOptional } from '@nestjs/swagger';
import {
    CHECKPOINT_APPLICABILITY_MAX,
    CHECKPOINT_EXCLUDED_BY_MAX,
    METHODOLOGY_PASS_VOTES,
    METHODOLOGY_PASS_VOTES_DEFAULT,
    type MethodologyApplicability,
    type MethodologyCheckpointStabilityFields,
    type MethodologyPassVotes,
    type MethodologyStabilityFields,
} from '../methodology-stability.types';
import {
    MethodologyCheckpointFailDto,
    MethodologyGoalFieldsDto,
} from './methodology-goal-config.dto';

/**
 * Swagger-описание полей устойчивости в конфиге методики (04.12.2026):
 * взаимоисключение и применимость пункта, голосование прохода. Как и весь
 * конфиг, проверяется валидатором call-lib (parseMethodology) —
 * class-validator здесь не нужен. Классы пункта и конфига
 * (methodology-config.dto) наследуют поля отсюда.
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

    @ApiPropertyOptional({
        description:
            'Строгие ворота: когда по onlyWhenDone или notWhenDone пункт ' +
            'неприменим, он «неприменимо» при любом ответе модели — и ' +
            '«выполнен», и спорном, и неустойчивом (не проверенный из-за сбоя ' +
            'не меняется). Только вместе с onlyWhenDone или notWhenDone; ' +
            'true или без поля.',
        example: true,
        type: Boolean,
        enum: [true],
    })
    strict?: true;

    @ApiPropertyOptional({
        description:
            'Пункт-ворота: у него бывает только «выполнен» или «неприменимо» — ' +
            'ответ модели «не выполнен» становится «неприменимо». Может стоять ' +
            'без списков; true или без поля.',
        example: true,
        type: Boolean,
        enum: [true],
    })
    neverMissed?: true;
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

/** Названия групп, цели и голосование прохода — поля верхнего уровня конфига. */
export class MethodologyStabilityFieldsDto
    extends MethodologyGoalFieldsDto
    implements MethodologyStabilityFields
{
    @ApiPropertyOptional({
        description:
            'Голосование прохода методики: 3 — каждый запрос прохода (весь ' +
            'проход в режиме single, запрос каждой группы пунктов в режиме ' +
            'groups) задаётся трижды, вывод по пункту — большинством; ответы ' +
            'разошлись без большинства — пункт «неустойчив» (не засчитывается ' +
            'и не штрафует). Запросов к модели втрое больше при том же числе ' +
            'одновременных. Нет поля или 1 — каждый запрос один раз, как раньше.',
        enum: METHODOLOGY_PASS_VOTES,
        default: METHODOLOGY_PASS_VOTES_DEFAULT,
        example: 3,
        type: Number,
    })
    passVotes?: MethodologyPassVotes;
}
