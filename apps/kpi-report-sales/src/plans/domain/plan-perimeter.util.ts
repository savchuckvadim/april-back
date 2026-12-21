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
    planPerimeterUsersForbiddenMessage,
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

/**
 * Норма сразу нескольким адресатам (сотрудники или «для всех» — `null`):
 * каждый — той же проверкой, что одиночный (`assertPlanPerimeter`). Хоть
 * один вне периметра — 403 на всё добавление; при нескольких сотрудниках
 * текст называет, кто вне периметра (номера в Битриксе, без кодов).
 */
export function assertPlanPerimeterTargets(
    perimeter: PlanPerimeter,
    targets: readonly (number | null)[],
): void {
    const userIds = targets.filter(
        (target): target is number => target !== null,
    );
    if (userIds.length < targets.length) {
        assertPlanPerimeter(perimeter, null);
    }
    if (userIds.length === 1) {
        assertPlanPerimeter(perimeter, userIds[0]);
        return;
    }
    const outside = userIds.filter(
        userId => !inPlanPerimeter(perimeter, userId),
    );
    if (outside.length) {
        throw new ForbiddenException(
            planPerimeterUsersForbiddenMessage(outside),
        );
    }
}
