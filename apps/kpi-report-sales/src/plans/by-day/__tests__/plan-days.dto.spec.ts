import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GUARDS_METADATA } from '@nestjs/common/constants';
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

describe('ручки планов по дням — валидация', () => {
    it.each([0, 0.5, 1])('доля дня %s — принимается', async share => {
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...DOMAIN,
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
                ...DOMAIN,
                userId: 25,
                day: '2026-12-11',
                share,
            }),
        ).toContain('share');
    });

    it('причина — только из справочника', async () => {
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...DOMAIN,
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
                ...DOMAIN,
                userId: 25,
                day,
                share: 1,
            }),
        ).toContain('day');
    });

    it('значение нормы и правки — не меньше нуля, срок и код — из справочников', async () => {
        const norm = {
            ...DOMAIN,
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
                ...DOMAIN,
                userId: 25,
                day: '2026-12-11',
                code: 'calls_done',
                value: -0.01,
            }),
        ).toContain('value');
        expect(
            await errorsOf(PlanOverrideSaveRequestDto, {
                ...DOMAIN,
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
    });
});

describe('ручки планов по дням — права', () => {
    it('те же, что у сохранения планов в полях: guard-ов нет ни там, ни здесь (доступ гейтит фронт)', () => {
        const guardsOf = (target: object): unknown =>
            Reflect.getMetadata(GUARDS_METADATA, target) ?? null;
        const reference = guardsOf(PlansController);
        expect(guardsOf(PlanNormsController)).toEqual(reference);
        expect(guardsOf(PlanDaysController)).toEqual(reference);
        const methodOf = (proto: object, name: string): object =>
            (Object.getOwnPropertyDescriptor(proto, name)?.value as object) ??
            {};
        expect(
            guardsOf(methodOf(PlansController.prototype, 'saveTargets')),
        ).toEqual(guardsOf(methodOf(PlanNormsController.prototype, 'add')));
    });
});
