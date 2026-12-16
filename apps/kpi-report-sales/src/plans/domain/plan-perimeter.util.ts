/**
 * Периметр того, кто правит планы (право — фронтовое `PLANS_CONFIGURE`):
 * чьи нормы, дни и правки он видит и меняет — как фронтовой список
 * сотрудников (`visibleUsers` из `computeDepartmentScope`), общий источник
 * на бэке — роль из структуры отделов продаж
 * (`BxDepartmentStructureService.getStructure`, `currentUser`):
 *  - суперпользователь April и ЦУП (headOf cup) — весь портал;
 *  - руководитель ОП — сотрудники своих отделов: `subordinateIds` (тот же
 *    уровень видимости, что у фронта: свои ОП или, по настройке портала,
 *    вся структура) и он сам.
 * Норма «для всех» — только если периметр = все сотрудники продаж портала
 * (весь портал, видимость «вся структура» или руководитель всех ОП —
 * на портале с одним ОП). Чистые функции.
 */
import { ForbiddenException } from '@nestjs/common';
import {
    EBxDepartmentHeadType,
    EBxVisibilityLevel,
    type BxDepartmentStructureResponseDto,
} from '@lib/bx-department/dto/bx-department-structure.dto';
import {
    PLAN_COMMON_NORM_FORBIDDEN_MESSAGE,
    PLAN_PERIMETER_FORBIDDEN_MESSAGE,
} from '../by-day/constants/plan-days.const';

/** Чьи планы видит и правит тот, у кого есть право на планы. */
export interface PlanPerimeter {
    /** null — весь портал; иначе — Bitrix ID сотрудников периметра. */
    userIds: ReadonlySet<number> | null;
    /** Периметр — все сотрудники продаж портала: можно нормы «для всех». */
    allSales: boolean;
}

/** Весь портал: суперпользователь April, ЦУП. */
export const PLAN_PORTAL_PERIMETER: PlanPerimeter = Object.freeze({
    userIds: null,
    allSales: true,
});

/**
 * Пустой периметр — ничего не видно (планы по дням выключены: право не
 * проверялось, ответ «выключено» без данных).
 */
export const PLAN_NO_PERIMETER: PlanPerimeter = Object.freeze({
    userIds: new Set<number>(),
    allSales: false,
});

/** Структура отделов продаж, нужная периметру. */
export type PlanPerimeterStructure = Pick<
    BxDepartmentStructureResponseDto,
    'salesDepartments' | 'currentUser'
>;

/** Периметр по роли из структуры отделов продаж (право уже проверено). */
export function planPerimeterOf(
    structure: PlanPerimeterStructure,
): PlanPerimeter {
    const { currentUser } = structure;
    if (
        currentUser.isSuperUser ||
        currentUser.headOf === EBxDepartmentHeadType.cup
    ) {
        return PLAN_PORTAL_PERIMETER;
    }
    const headed = new Set((currentUser.headOfDepartmentIds ?? []).map(Number));
    const salesIds = (structure.salesDepartments ?? []).map(sales =>
        Number(sales.department.ID),
    );
    return {
        userIds: new Set([
            ...(currentUser.subordinateIds ?? []).map(Number),
            Number(currentUser.userId),
        ]),
        allSales:
            currentUser.visibility === EBxVisibilityLevel.all ||
            salesIds.every(id => headed.has(id)),
    };
}

/** Сотрудник в периметре. */
export const inPlanPerimeter = (
    perimeter: PlanPerimeter,
    userId: number,
): boolean => perimeter.userIds === null || perimeter.userIds.has(userId);

/** Только сотрудники периметра (чужие отброшены), порядок сохранён. */
export const planPerimeterUserIds = (
    perimeter: PlanPerimeter,
    userIds: readonly number[],
): number[] => userIds.filter(userId => inPlanPerimeter(perimeter, userId));

/**
 * Нормы, видимые в периметре: личные — только сотрудников периметра,
 * «для всех» — всем, у кого есть право на планы.
 */
export const planPerimeterNorms = <T extends { userId: number | null }>(
    perimeter: PlanPerimeter,
    norms: readonly T[],
): T[] =>
    norms.filter(
        norm => norm.userId === null || inPlanPerimeter(perimeter, norm.userId),
    );

/**
 * Правка сотрудника (`userId`) или нормы «для всех» (`null`): вне
 * периметра — 403 с понятным текстом.
 */
export function assertPlanPerimeter(
    perimeter: PlanPerimeter,
    userId: number | null,
): void {
    if (userId === null) {
        if (!perimeter.allSales) {
            throw new ForbiddenException(PLAN_COMMON_NORM_FORBIDDEN_MESSAGE);
        }
        return;
    }
    if (!inPlanPerimeter(perimeter, userId)) {
        throw new ForbiddenException(PLAN_PERIMETER_FORBIDDEN_MESSAGE);
    }
}
