/**
 * Адресаты новой версии нормы (norms/add): один сотрудник (`userId`),
 * список сотрудников (`userIds` — каждому своя версия) или «для всех»
 * (ни того, ни другого). Поля взаимоисключающие; повторы в списке
 * схлопываются. Чистые функции.
 */
import { BadRequestException } from '@nestjs/common';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';

/** Адресат версии нормы: Bitrix ID сотрудника или null — «для всех». */
export type PlanNormTarget = number | null;

/** Адресаты одного добавления — хотя бы один. */
export type PlanNormTargets = readonly [PlanNormTarget, ...PlanNormTarget[]];

/** Поля адресата в запросе добавления нормы. */
export interface PlanNormTargetFields {
    userId?: number | null;
    userIds?: readonly number[] | null;
}

/** Переданы и сотрудник, и список — взаимоисключающие поля (null — не передан). */
export const hasBothNormTargets = (fields: PlanNormTargetFields): boolean =>
    fields.userId !== undefined &&
    fields.userId !== null &&
    fields.userIds !== undefined &&
    fields.userIds !== null;

/**
 * Кому версии нормы: список (без повторов) → каждому сотруднику; один
 * сотрудник → ему; ничего → «для всех» (`[null]`). Оба поля или пустой
 * список — 400 (DTO не пропускает их раньше; здесь — на случай вызова в
 * обход валидации, чтобы пустой список не стал нормой «для всех»).
 */
export function planNormTargetsOf(
    fields: PlanNormTargetFields,
): PlanNormTargets {
    if (hasBothNormTargets(fields)) {
        throw new BadRequestException(MESSAGES.normUserIdsWithUserId);
    }
    if (fields.userIds === undefined || fields.userIds === null) {
        return [fields.userId ?? null];
    }
    // Без повторов, в порядке первого появления.
    const [first, ...rest] = [...new Set(fields.userIds)];
    if (first === undefined) {
        throw new BadRequestException(MESSAGES.normUserIdsEmpty);
    }
    return [first, ...rest];
}
