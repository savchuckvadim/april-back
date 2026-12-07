import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    METHODOLOGY_CONDITION_OPS,
    METHODOLOGY_FACT_FIELDS,
    type MethodologyCondition,
    type MethodologyConditionOp,
    type MethodologyFactField,
    type MethodologyFactValue,
} from '../methodology.types';

/**
 * Swagger-описание условия методики — вынесено из methodology-config.dto
 * (07.12.2026), чтобы его делили пункт конфига и поле `facts`
 * (methodology-facts-config.dto) без круговых импортов. Реэкспорт — через
 * methodology-config.dto, имя класса прежнее.
 */

/** Условие ограничителя или правила пункта. */
export class MethodologyConditionDto implements MethodologyCondition {
    @ApiProperty({
        description:
            'Операция: is / not — равенство; empty / not_empty — пусто; ' +
            'lt / lte / gt / gte — числа; above_norm / within_norm — против ' +
            'нормы типа; checkpoint_missed / checkpoint_done — статус пункта.',
        enum: METHODOLOGY_CONDITION_OPS,
        example: 'is',
    })
    op: MethodologyConditionOp;

    @ApiPropertyOptional({
        description: 'Факт разбора (для всех операций, кроме checkpoint_*).',
        enum: METHODOLOGY_FACT_FIELDS,
        example: 'needsFound',
    })
    field?: MethodologyFactField;

    @ApiPropertyOptional({
        description:
            'Значение сравнения для is / not / lt / lte / gt / gte (true/false, число, строка или null).',
        example: false,
        oneOf: [{ type: 'boolean' }, { type: 'number' }, { type: 'string' }],
        nullable: true,
    })
    value?: MethodologyFactValue;

    @ApiPropertyOptional({
        description: 'Код пункта для checkpoint_missed / checkpoint_done.',
        example: 'pres.needs_confirmed',
        type: String,
    })
    checkpoint?: string;
}
