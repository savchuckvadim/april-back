import { ApiPropertyOptional } from '@nestjs/swagger';
import {
    CHECKPOINT_FACTS_CONDITIONS_MAX,
    type MethodologyCheckpointFacts,
    type MethodologyCheckpointFactsField,
} from '../methodology-facts.types';
import { MethodologyConditionDto } from './methodology-condition.dto';
import { MethodologyCheckpointStabilityDto } from './methodology-stability-config.dto';

/**
 * Swagger-описание поля `facts` пункта (07.12.2026): сверка вердикта модели
 * с фактами того же разбора. Как и весь конфиг, проверяется валидатором
 * call-lib (parseMethodology) — class-validator здесь не нужен. Пункт
 * конфига (methodology-config.dto) наследует поле отсюда.
 */

/** Условия пункта по фактам разбора: confirm и deny, внутри списка — И. */
export class MethodologyCheckpointFactsDto
    implements MethodologyCheckpointFacts
{
    @ApiPropertyOptional({
        description:
            'По фактам пункт выполнен: модель поставила «пропущен», а все ' +
            'условия известны и выполнены — пункт «спорно» (в итогах ' +
            'разговора записано иначе), не засчитывается и не штрафует. ' +
            'Только условия по фактам разбора (без checkpoint_*, above_norm, ' +
            `within_norm); от 1 до ${CHECKPOINT_FACTS_CONDITIONS_MAX}. ` +
            'confirm также снимает спор «цитата не доказывает пункт» у ' +
            'выполненного пункта.',
        type: [MethodologyConditionDto],
        example: [
            { op: 'is', field: 'nextStepSet', value: true },
            { op: 'is', field: 'nextStepKind', value: 'presentation' },
            { op: 'is', field: 'nextStepHasWhen', value: true },
        ],
        minItems: 1,
        maxItems: CHECKPOINT_FACTS_CONDITIONS_MAX,
    })
    confirm?: MethodologyConditionDto[];

    @ApiPropertyOptional({
        description:
            'По фактам пункт не выполнен: модель поставила «выполнен», а все ' +
            'условия известны и выполнены — пункт «спорно». Те же правила ' +
            `условий; от 1 до ${CHECKPOINT_FACTS_CONDITIONS_MAX}.`,
        type: [MethodologyConditionDto],
        example: [{ op: 'is', field: 'nextStepSet', value: false }],
        minItems: 1,
        maxItems: CHECKPOINT_FACTS_CONDITIONS_MAX,
    })
    deny?: MethodologyConditionDto[];

    @ApiPropertyOptional({
        description:
            'Спор ответа модели с итогами разговора решают итоги: сработал ' +
            'deny — пункт «пропущен», сработал confirm — «выполнен» (и у ' +
            'спорного или неустойчивого ответа модели). Не сработал ни один ' +
            'список или сработали оба — остаётся ответ модели. Не задано — ' +
            'пункт при споре «спорно», как раньше.',
        type: Boolean,
        enum: [true],
        example: true,
    })
    decide?: true;
}

/** Формулировка «не сделано», устойчивость и сверка с фактами пункта. */
export class MethodologyCheckpointFactsFieldDto
    extends MethodologyCheckpointStabilityDto
    implements MethodologyCheckpointFactsField
{
    @ApiPropertyOptional({
        description:
            'Сверка вердикта модели с фактами разбора; хотя бы один список. ' +
            'Только у пункта-проверки без правила. Не задано — сверки нет.',
        type: MethodologyCheckpointFactsDto,
    })
    facts?: MethodologyCheckpointFactsDto;
}
