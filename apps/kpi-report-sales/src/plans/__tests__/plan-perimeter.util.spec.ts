import { ForbiddenException } from '@nestjs/common';
import {
    assertPlanPerimeter,
    PLAN_PORTAL_PERIMETER,
    planPerimeterNorms,
    planPerimeterOf,
    planPerimeterUserIds,
    type PlanPerimeterStructure,
} from '../domain/plan-perimeter.util';

/** Структура продаж: ОП 41 и 49, текущий пользователь — по заданию. */
const structureOf = (
    currentUser: Record<string, unknown>,
    salesIds: number[] = [41, 49],
): PlanPerimeterStructure =>
    ({
        salesDepartments: salesIds.map(id => ({ department: { ID: id } })),
        currentUser: {
            userId: 1,
            isSuperUser: false,
            headOfDepartmentIds: [],
            subordinateIds: [],
            ...currentUser,
        },
    }) as unknown as PlanPerimeterStructure;

describe('периметр планов — как фронтовой список сотрудников', () => {
    it('ЦУП и суперпользователь — весь портал, нормы «для всех» можно', () => {
        expect(planPerimeterOf(structureOf({ headOf: 'cup' }))).toBe(
            PLAN_PORTAL_PERIMETER,
        );
        expect(
            planPerimeterOf(structureOf({ headOf: 'op', isSuperUser: true })),
        ).toBe(PLAN_PORTAL_PERIMETER);
        expect(() =>
            assertPlanPerimeter(PLAN_PORTAL_PERIMETER, 99999),
        ).not.toThrow();
        expect(() =>
            assertPlanPerimeter(PLAN_PORTAL_PERIMETER, null),
        ).not.toThrow();
    });

    it('руководитель ОП — сотрудники своих отделов (subordinateIds) и он сам; на портале с двумя ОП «для всех» — 403', () => {
        const perimeter = planPerimeterOf(
            structureOf({
                headOf: 'op',
                visibility: 'department',
                headOfDepartmentIds: [41],
                subordinateIds: [25, 31],
            }),
        );

        expect(planPerimeterUserIds(perimeter, [31, 77, 1, 25])).toEqual([
            31, 1, 25,
        ]);
        expect(() => assertPlanPerimeter(perimeter, 25)).not.toThrow();
        expect(() => assertPlanPerimeter(perimeter, 77)).toThrow(
            ForbiddenException,
        );
        expect(() => assertPlanPerimeter(perimeter, 77)).toThrow(
            'Сотрудник не из ваших отделов продаж',
        );
        expect(() => assertPlanPerimeter(perimeter, null)).toThrow(
            'Норму «для всех» задаёт тот, кто видит всех сотрудников продаж',
        );
    });

    it('руководитель единственного ОП портала или с видимостью «вся структура» — нормы «для всех» можно', () => {
        const single = planPerimeterOf(
            structureOf(
                {
                    headOf: 'op',
                    visibility: 'department',
                    headOfDepartmentIds: [41],
                },
                [41],
            ),
        );
        const widened = planPerimeterOf(
            structureOf({
                headOf: 'op',
                visibility: 'all',
                headOfDepartmentIds: [41, 49],
                subordinateIds: [25, 31, 40],
            }),
        );

        expect(single.allSales).toBe(true);
        expect(widened.allSales).toBe(true);
        expect(() => assertPlanPerimeter(widened, null)).not.toThrow();
        // Вне структуры продаж руководитель ОП не правит и при «всей структуре».
        expect(() => assertPlanPerimeter(widened, 77)).toThrow(
            ForbiddenException,
        );
    });

    it('список норм: личные — только периметра, «для всех» — всем с правом', () => {
        const perimeter = planPerimeterOf(
            structureOf({
                headOf: 'op',
                visibility: 'department',
                headOfDepartmentIds: [41],
                subordinateIds: [25],
            }),
        );
        const norms = [
            { id: 'a', userId: 25 },
            { id: 'b', userId: 77 },
            { id: 'c', userId: null },
        ];

        expect(planPerimeterNorms(perimeter, norms).map(n => n.id)).toEqual([
            'a',
            'c',
        ]);
        expect(planPerimeterNorms(PLAN_PORTAL_PERIMETER, norms)).toHaveLength(
            3,
        );
        expect(
            planPerimeterUserIds({ userIds: new Set(), allSales: false }, [25]),
        ).toEqual([]);
    });
});
