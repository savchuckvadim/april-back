import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { PORTAL_SESSION_VIEW_AS_KEY, PortalSessionGuard } from '@lib/auth';
import {
    mayConfigurePlans,
    PlanEditAccessService,
} from '../../services/plan-edit-access.service';
import { PlansController } from '../../plans.controller';
import { PlanDaysController } from '../controllers/plan-days.controller';
import { PlanNormsController } from '../controllers/plan-norms.controller';
import {
    PlanDaySaveRequestDto,
    PlanOverrideSaveRequestDto,
} from '../dto/plan-day-marks.dto';
import { PlanNormAddRequestDto } from '../dto/plan-norms.dto';
import { PlanPeriodRequestDto } from '../dto/plan-period.dto';
import { PlanCalendarRequestDto } from '../dto/plan-calendar.dto';
import { assertPeriod } from '../services/plan-days-query.service';

type Ctor<T> = new () => T;

async function errorsOf<T extends object>(
    type: Ctor<T>,
    plain: Record<string, unknown>,
): Promise<string[]> {
    const errors = await validate(plainToInstance(type, plain), {
        whitelist: true,
    });
    return errors.map(error => error.property);
}

const DOMAIN = { domain: 'alfacentr.bitrix24.ru' };
/** Правки: портал и пользователь сессии (автор). */
const EDITOR = { ...DOMAIN, requesterUserId: '447' };

describe('ручки планов по дням — валидация', () => {
    it.each([0, 0.5, 1])('доля дня %s — принимается', async share => {
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...EDITOR,
                userId: 25,
                day: '2026-12-11',
                share,
                reason: 'sick',
            }),
        ).toEqual([]);
    });

    it.each([0.25, 2, -1, '1'])('доля дня %s — отклоняется', async share => {
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...EDITOR,
                userId: 25,
                day: '2026-12-11',
                share,
            }),
        ).toContain('share');
    });

    it('причина — только из справочника', async () => {
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...EDITOR,
                userId: 25,
                day: '2026-12-11',
                share: 0,
                reason: 'hangover',
            }),
        ).toContain('reason');
    });

    it.each([
        '2026-02-30',
        '2026-13-01',
        '11.12.2026',
        '1999-12-31',
        '2026-12-11T10:00',
    ])('дата %s — отклоняется', async day => {
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...EDITOR,
                userId: 25,
                day,
                share: 1,
            }),
        ).toContain('day');
    });

    it('значение нормы и правки — не меньше нуля, срок и код — из справочников', async () => {
        const norm = {
            ...EDITOR,
            code: 'calls_done',
            periodUnit: 'week',
            value: 50,
            validFrom: '2026-12-01',
        };
        expect(await errorsOf(PlanNormAddRequestDto, norm)).toEqual([]);
        expect(
            await errorsOf(PlanNormAddRequestDto, { ...norm, value: -1 }),
        ).toContain('value');
        expect(
            await errorsOf(PlanNormAddRequestDto, {
                ...norm,
                periodUnit: 'decade',
            }),
        ).toContain('periodUnit');
        expect(
            await errorsOf(PlanNormAddRequestDto, { ...norm, code: 'nope' }),
        ).toContain('code');
        expect(
            await errorsOf(PlanNormAddRequestDto, { ...norm, userId: 0 }),
        ).toContain('userId');
        expect(
            await errorsOf(PlanNormAddRequestDto, { ...norm, userId: null }),
        ).toEqual([]);
        expect(
            await errorsOf(PlanOverrideSaveRequestDto, {
                ...EDITOR,
                userId: 25,
                day: '2026-12-11',
                code: 'calls_done',
                value: -0.01,
            }),
        ).toContain('value');
        expect(
            await errorsOf(PlanOverrideSaveRequestDto, {
                ...EDITOR,
                userId: 25,
                day: '2026-12-11',
                code: 'calls_done',
                value: 0,
            }),
        ).toEqual([]);
    });

    it('период и календарь: даты, месяц, сотрудники', async () => {
        const period = {
            ...DOMAIN,
            userIds: [25],
            from: '2026-12-01',
            to: '2026-12-31',
        };
        expect(await errorsOf(PlanPeriodRequestDto, period)).toEqual([]);
        expect(
            await errorsOf(PlanPeriodRequestDto, { ...period, userIds: [] }),
        ).toContain('userIds');
        expect(
            await errorsOf(PlanPeriodRequestDto, {
                ...period,
                to: '2026-12-32',
            }),
        ).toContain('to');
        expect(
            await errorsOf(PlanCalendarRequestDto, {
                ...DOMAIN,
                month: '2026-13',
                userIds: [25],
            }),
        ).toContain('month');
    });

    it('период: начало позже конца и слишком длинный — 400', () => {
        expect(() => assertPeriod('2026-12-31', '2026-12-01', false)).toThrow(
            'позже',
        );
        expect(() => assertPeriod('2026-01-01', '2027-12-31', true)).toThrow(
            '400',
        );
        expect(() =>
            assertPeriod('2026-01-01', '2026-12-31', false),
        ).not.toThrow();
        // 500 сотрудников × 11 показателей × 31 день = 170 500 ячеек > 150 000.
        expect(() =>
            assertPeriod('2026-12-01', '2026-12-31', true, {
                users: 500,
                codes: 11,
            }),
        ).toThrow('ячеек');
        expect(() =>
            assertPeriod('2026-12-01', '2026-12-31', false, {
                users: 500,
                codes: 11,
            }),
        ).not.toThrow();
    });
});

describe('ручки планов по дням — права', () => {
    const guardsOf = (target: object): unknown[] =>
        (Reflect.getMetadata(GUARDS_METADATA, target) as unknown[]) ?? [];
    const viewAsOf = (target: object): unknown =>
        Reflect.getMetadata(PORTAL_SESSION_VIEW_AS_KEY, target);
    const methodOf = (proto: object, name: string): object =>
        (Object.getOwnPropertyDescriptor(proto, name)?.value as object) ?? {};

    it('все ручки планов — под сессией портала; правки — с закрытым «Смотреть как…»', () => {
        const reads: [object, string][] = [
            [PlanNormsController.prototype, 'list'],
            [PlanDaysController.prototype, 'calendar'],
            [PlanDaysController.prototype, 'period'],
            [PlansController.prototype, 'getConfig'],
            [PlansController.prototype, 'getTargets'],
        ];
        const writes: [object, string][] = [
            [PlanNormsController.prototype, 'add'],
            [PlanNormsController.prototype, 'delete'],
            [PlanNormsController.prototype, 'importLegacy'],
            [PlanDaysController.prototype, 'saveDay'],
            [PlanDaysController.prototype, 'saveOverride'],
            [PlanDaysController.prototype, 'deleteOverride'],
            [PlansController.prototype, 'saveTargets'],
            [PlansController.prototype, 'saveConfig'],
        ];
        for (const [proto, name] of [...reads, ...writes]) {
            expect(guardsOf(methodOf(proto, name))).toContain(
                PortalSessionGuard,
            );
        }
        for (const [proto, name] of writes) {
            expect(viewAsOf(methodOf(proto, name))).toBe(false);
        }
        for (const [proto, name] of reads) {
            expect(viewAsOf(methodOf(proto, name))).toBeUndefined();
        }
    });

    it('менять планы — как фронтовое PLANS_CONFIGURE: ОП, ЦУП и суперпользователь (роль cup); группа и рядовой — нет', () => {
        expect(mayConfigurePlans({ role: 'cup' })).toBe(true);
        expect(mayConfigurePlans({ role: 'op' })).toBe(true);
        expect(mayConfigurePlans({ role: 'group' })).toBe(false);
        expect(mayConfigurePlans({ role: 'manager' })).toBe(false);
    });

    it('PlanEditAccessService: роль из структуры отделов продаж; нет права — 403', async () => {
        const resolve = jest
            .fn()
            .mockResolvedValueOnce({ role: 'op', visibleManagerIds: null })
            .mockResolvedValueOnce({ role: 'group', visibleManagerIds: ['1'] })
            .mockResolvedValueOnce({
                role: 'cup',
                visibleManagerIds: null,
                isSuperUser: true,
            });
        const service = new PlanEditAccessService({ resolve } as never);

        await expect(
            service.assertCanEdit('a.bitrix24.ru', '1'),
        ).resolves.toBeUndefined();
        await expect(
            service.assertCanEdit('a.bitrix24.ru', '2'),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(
            service.assertCanEdit('a.bitrix24.ru', '3'),
        ).resolves.toBeUndefined();
        expect(resolve).toHaveBeenCalledWith('a.bitrix24.ru', '2');
    });

    it('правка без requesterUserId — 400 (автор — пользователь сессии)', async () => {
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...DOMAIN,
                userId: 25,
                day: '2026-12-11',
                share: 1,
            }),
        ).toContain('requesterUserId');
    });
});
