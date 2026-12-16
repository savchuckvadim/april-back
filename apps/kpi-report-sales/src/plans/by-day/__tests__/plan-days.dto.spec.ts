import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
    PlanDaySaveRequestDto,
    PlanOverrideSaveRequestDto,
} from '../dto/plan-day-marks.dto';
import { PlanNormAddRequestDto } from '../dto/plan-norms.dto';
import { PlanPeriodRequestDto } from '../dto/plan-period.dto';
import { PlanCalendarRequestDto } from '../dto/plan-calendar.dto';
import { assertPeriod } from '../services/plan-days-query.service';
import { PlanEditorRequestDto } from '../dto/plan-days-common.dto';
import { PLAN_CALENDAR_MAX_DAYS } from '../constants/plan-days.const';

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
        // Потолок нормы — integer-поле плана, куда её пишет зеркало.
        expect(
            await errorsOf(PlanNormAddRequestDto, {
                ...norm,
                value: 2_147_483_647,
            }),
        ).toEqual([]);
        expect(
            await errorsOf(PlanNormAddRequestDto, {
                ...norm,
                value: 2_147_483_647.01,
            }),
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
                ...EDITOR,
                month: '2026-13',
                userIds: [25],
            }),
        ).toContain('month');
        // Календарь (причины отсутствий) — только с пользователем сессии.
        expect(
            await errorsOf(PlanCalendarRequestDto, {
                ...DOMAIN,
                month: '2026-12',
                userIds: [25],
            }),
        ).toContain('requesterUserId');
        expect(await errorsOf(PlanEditorRequestDto, { ...DOMAIN })).toContain(
            'requesterUserId',
        );
    });

    it('сотрудник — до 2 147 483 647 (Int в Prisma): больше — 400, а не сбой базы', async () => {
        const INT_MAX = 2_147_483_647;
        const day = { ...EDITOR, day: '2026-12-11', share: 1 };
        const norm = {
            ...EDITOR,
            code: 'calls_done',
            periodUnit: 'month',
            value: 50,
            validFrom: '2026-12-01',
        };
        const period = { ...DOMAIN, from: '2026-12-01', to: '2026-12-31' };
        const calendar = { ...EDITOR, month: '2026-12' };

        expect(
            await errorsOf(PlanDaySaveRequestDto, { ...day, userId: INT_MAX }),
        ).toEqual([]);
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...day,
                userId: INT_MAX + 1,
            }),
        ).toContain('userId');
        expect(
            await errorsOf(PlanOverrideSaveRequestDto, {
                ...EDITOR,
                day: '2026-12-11',
                code: 'calls_done',
                value: 1,
                userId: INT_MAX + 1,
            }),
        ).toContain('userId');
        expect(
            await errorsOf(PlanNormAddRequestDto, {
                ...norm,
                userId: INT_MAX + 1,
            }),
        ).toContain('userId');
        expect(
            await errorsOf(PlanPeriodRequestDto, {
                ...period,
                userIds: [25, INT_MAX + 1],
            }),
        ).toContain('userIds');
        expect(
            await errorsOf(PlanCalendarRequestDto, {
                ...calendar,
                userIds: [INT_MAX + 1],
            }),
        ).toContain('userIds');
        expect(
            await errorsOf(PlanCalendarRequestDto, {
                ...calendar,
                userIds: [25, INT_MAX],
            }),
        ).toEqual([]);
    });

    it('календарь: не больше одного месяца за запрос и не больше 150 тыс. ячеек — иначе 400', () => {
        expect(() =>
            assertPeriod(
                '2026-12-01',
                '2027-01-31',
                true,
                { users: 1, codes: 1 },
                PLAN_CALENDAR_MAX_DAYS,
            ),
        ).toThrow('31 дней');
        expect(() =>
            assertPeriod(
                '2026-12-01',
                '2026-12-31',
                true,
                { users: 1, codes: 1 },
                PLAN_CALENDAR_MAX_DAYS,
            ),
        ).not.toThrow();
        expect(() =>
            assertPeriod(
                '2026-12-01',
                '2026-12-31',
                true,
                { users: 500, codes: 11 },
                PLAN_CALENDAR_MAX_DAYS,
            ),
        ).toThrow('ячеек');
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
