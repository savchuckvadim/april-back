import { registerDecorator, type ValidationOptions } from 'class-validator';
import { PLAN_NORMS_BEGINNING } from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import { PLAN_DAY_PATTERN } from './plan-days-common.dto';

/**
 * Дата общей нормы — позже «начала времён» (`PLAN_NORMS_BEGINNING`): с
 * этой даты действуют перенесённые из полей личные нормы, а при одной дате
 * начала важнее личная — общая с «всегда» никого бы не заменила. Не дата
 * в виде ГГГГ-ММ-ДД — не проверяется (формат отклонят свои валидаторы).
 */
export const isPlanCommonNormDay = (value: unknown): boolean =>
    typeof value !== 'string' ||
    !PLAN_DAY_PATTERN.test(value) ||
    value > PLAN_NORMS_BEGINNING;

/** Валидатор даты общей нормы: «всегда» и раньше — 400 по-русски. */
export function IsPlanCommonNormDay(
    options?: ValidationOptions,
): PropertyDecorator {
    return (target: object, propertyName: string | symbol): void => {
        registerDecorator({
            name: 'isPlanCommonNormDay',
            target: target.constructor,
            propertyName: String(propertyName),
            options: {
                message: MESSAGES.commonNormValidFromBeginning,
                ...options,
            },
            validator: { validate: isPlanCommonNormDay },
        });
    };
}
