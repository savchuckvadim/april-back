import {
    registerDecorator,
    type ValidationArguments,
    type ValidationOptions,
} from 'class-validator';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import {
    hasBothNormTargets,
    type PlanNormTargetFields,
} from '../domain/plan-norm-targets.util';

/**
 * Валидатор поля `userIds` добавления нормы: список сотрудников — только
 * без `userId` (оба — 400 по-русски). Ставится после `@IsOptional`: без
 * списка не проверяется, `userId` null — «не передан».
 */
export function IsWithoutPlanNormUserId(
    options?: ValidationOptions,
): PropertyDecorator {
    return (target: object, propertyName: string | symbol): void => {
        registerDecorator({
            name: 'withoutPlanNormUserId',
            target: target.constructor,
            propertyName: String(propertyName),
            options: { message: MESSAGES.normUserIdsWithUserId, ...options },
            validator: {
                validate(_value: unknown, args: ValidationArguments): boolean {
                    return !hasBothNormTargets(
                        args.object as PlanNormTargetFields,
                    );
                },
            },
        });
    };
}
