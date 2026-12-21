import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
    PLAN_PORTAL_PERIMETER,
    assertPlanPerimeterTargets,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import {
    PLAN_PERIMETER_NAMED_USERS_MAX,
    planPerimeterUsersForbiddenMessage,
} from '../constants/plan-days.const';
import { PLAN_VALIDATION_MESSAGES as MESSAGES } from '../constants/plan-validation-messages.const';
import { planNormTargetsOf } from '../domain/plan-norm-targets.util';

/** Руководитель одного из двух ОП: свои — 25, 31 и он сам. */
const OP_PERIMETER: PlanPerimeter = {
    userIds: new Set([25, 31, 447]),
    allSales: false,
};

/** Текст 403 перечнем (то, что увидит руководитель). */
function forbiddenText(run: () => void): string {
    try {
        run();
    } catch (error) {
        expect(error).toBeInstanceOf(ForbiddenException);
        return (error as ForbiddenException).message;
    }
    throw new Error('ожидался 403');
}

describe('planNormTargetsOf — кому версии нормы', () => {
    it('ни сотрудника, ни списка — «для всех»; userId null — то же', () => {
        expect(planNormTargetsOf({})).toEqual([null]);
        expect(planNormTargetsOf({ userId: null })).toEqual([null]);
        expect(planNormTargetsOf({ userId: null, userIds: null })).toEqual([
            null,
        ]);
    });

    it('один сотрудник — ему', () => {
        expect(planNormTargetsOf({ userId: 25 })).toEqual([25]);
    });

    it('список — каждому, без повторов, в порядке первого появления', () => {
        expect(planNormTargetsOf({ userIds: [31, 25, 31, 25, 40] })).toEqual([
            31, 25, 40,
        ]);
        expect(planNormTargetsOf({ userId: null, userIds: [25] })).toEqual([
            25,
        ]);
    });

    it('сотрудник и список вместе — 400 по-русски', () => {
        expect(() => planNormTargetsOf({ userId: 25, userIds: [31] })).toThrow(
            new BadRequestException(MESSAGES.normUserIdsWithUserId),
        );
    });

    it('пустой список в обход DTO — 400, а не норма «для всех»', () => {
        expect(() => planNormTargetsOf({ userIds: [] })).toThrow(
            new BadRequestException(MESSAGES.normUserIdsEmpty),
        );
    });
});

describe('assertPlanPerimeterTargets — периметр для нескольких сотрудников', () => {
    it('все свои — без отказа; весь портал — любые', () => {
        expect(() =>
            assertPlanPerimeterTargets(OP_PERIMETER, [25, 31, 447]),
        ).not.toThrow();
        expect(() =>
            assertPlanPerimeterTargets(PLAN_PORTAL_PERIMETER, [77, 78, null]),
        ).not.toThrow();
    });

    it('часть вне периметра — 403 на всё, в тексте — кто именно (только чужие)', () => {
        const text = forbiddenText(() =>
            assertPlanPerimeterTargets(OP_PERIMETER, [25, 77, 31, 78]),
        );

        expect(text).toContain('77, 78');
        expect(text).not.toMatch(/\b25\b|\b31\b/);
        expect(text).toContain('Нормы не добавлены никому');
    });

    it('один сотрудник вне периметра — та же проверка и тот же текст, что у одиночного userId', () => {
        expect(() => assertPlanPerimeterTargets(OP_PERIMETER, [77])).toThrow(
            'Сотрудник не из ваших отделов продаж',
        );
    });

    it('«для всех» при периметре не на всех — 403 с пояснением, как раньше', () => {
        expect(() => assertPlanPerimeterTargets(OP_PERIMETER, [null])).toThrow(
            'Норму «для всех» задаёт тот, кто видит всех сотрудников продаж',
        );
    });

    it('много чужих — первые 10 номеров и «и ещё N»', () => {
        const outside = Array.from(
            { length: PLAN_PERIMETER_NAMED_USERS_MAX + 5 },
            (_, index) => 1000 + index,
        );
        const text = planPerimeterUsersForbiddenMessage(outside);

        expect(text).toContain('1000, 1001');
        expect(text).toContain('1009 и ещё 5');
        expect(text).not.toContain('1010');
    });

    it('текст отказа — по-русски, без кодов ошибок', () => {
        const text = planPerimeterUsersForbiddenMessage([77, 78]);

        expect(text).toMatch(/[а-яё]/i);
        expect(text).not.toMatch(/FORBIDDEN|perimeter|userIds?/i);
    });
});
