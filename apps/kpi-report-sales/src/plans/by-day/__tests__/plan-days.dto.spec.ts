import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
    PlanDaySaveRequestDto,
    PlanOverrideSaveRequestDto,
} from '../dto/plan-day-marks.dto';
import { PlanNormAddRequestDto } from '../dto/plan-norm-add.dto';
import { PlanPeriodRequestDto } from '../dto/plan-period.dto';
import { PlanCalendarRequestDto } from '../dto/plan-calendar.dto';
import { assertPeriod } from '../services/plan-days-query.service';
import {
    PLAN_DAY_PATTERN,
    PLAN_MONTH_PATTERN,
    PlanEditorRequestDto,
} from '../dto/plan-days-common.dto';
import {
    PLAN_CALENDAR_MAX_DAYS,
    PLAN_DAY_TEXT_LIMITS,
    PLAN_INT_MAX,
    PLAN_NORM_VALUE_MAX,
    PLAN_VALUE_MAX,
} from '../constants/plan-days.const';
import {
    PLAN_DATE_YEARS,
    PLAN_VALIDATION_MESSAGES as MESSAGES,
    formatPlanNumber,
} from '../constants/plan-validation-messages.const';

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

/** Тексты отказа по одному полю — то, что уйдёт в message ответа 400. */
async function messagesOf<T extends object>(
    type: Ctor<T>,
    plain: Record<string, unknown>,
    property: string,
): Promise<string[]> {
    const errors = await validate(plainToInstance(type, plain), {
        whitelist: true,
    });
    return errors
        .filter(error => error.property === property)
        .flatMap(error => Object.values(error.constraints ?? {}));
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

describe('ручки планов по дням — тексты 400 по-русски', () => {
    const norm = {
        ...EDITOR,
        code: 'calls_done',
        periodUnit: 'month',
        value: 50,
        validFrom: '2026-12-01',
    };
    const day = { ...EDITOR, userId: 25, day: '2026-12-11', share: 1 };
    const override = {
        ...EDITOR,
        userId: 25,
        day: '2026-12-11',
        code: 'calls_done',
        value: 1,
    };

    interface MessageCase {
        title: string;
        dto: Ctor<object>;
        plain: Record<string, unknown>;
        property: string;
        message: string;
    }

    const cases: MessageCase[] = [
        {
            title: 'норма больше потолка поля',
            dto: PlanNormAddRequestDto,
            plain: { ...norm, value: PLAN_NORM_VALUE_MAX + 1 },
            property: 'value',
            message: 'Норма не больше 2 147 483 647',
        },
        {
            title: 'норма меньше нуля',
            dto: PlanNormAddRequestDto,
            plain: { ...norm, value: -1 },
            property: 'value',
            message: 'Норма не может быть отрицательной',
        },
        {
            title: 'норма с тремя знаками после запятой',
            dto: PlanNormAddRequestDto,
            plain: { ...norm, value: 10.555 },
            property: 'value',
            message: 'Норма — число, не больше 2 знаков после запятой',
        },
        {
            title: 'дата начала нормы раньше 2000 года',
            dto: PlanNormAddRequestDto,
            plain: { ...norm, validFrom: '1999-12-31' },
            property: 'validFrom',
            message:
                'Дата начала нормы — дата в виде ГГГГ-ММ-ДД, с 2000 по 2100 год',
        },
        {
            title: 'дата начала нормы, которой нет',
            dto: PlanNormAddRequestDto,
            plain: { ...norm, validFrom: '2026-02-30' },
            property: 'validFrom',
            message: 'Дата начала нормы: такой даты нет',
        },
        {
            title: 'план на день больше DECIMAL(14,2)',
            dto: PlanOverrideSaveRequestDto,
            plain: { ...override, value: 1_000_000_000_000 },
            property: 'value',
            message: 'План на день не больше 999 999 999 999,99',
        },
        {
            title: 'план на день меньше нуля',
            dto: PlanOverrideSaveRequestDto,
            plain: { ...override, value: -0.01 },
            property: 'value',
            message: 'План на день не может быть отрицательным',
        },
        {
            title: 'комментарий к плану на день длиннее 255',
            dto: PlanOverrideSaveRequestDto,
            plain: {
                ...override,
                comment: 'я'.repeat(PLAN_DAY_TEXT_LIMITS.overrideComment + 1),
            },
            property: 'comment',
            message: 'Комментарий к плану на день — не длиннее 255 знаков',
        },
        {
            title: 'комментарий к дню длиннее 1000',
            dto: PlanDaySaveRequestDto,
            plain: {
                ...day,
                comment: 'я'.repeat(PLAN_DAY_TEXT_LIMITS.dayComment + 1),
            },
            property: 'comment',
            message: 'Комментарий к дню — не длиннее 1 000 знаков',
        },
        {
            title: 'доля дня не из трёх',
            dto: PlanDaySaveRequestDto,
            plain: { ...day, share: 0.25 },
            property: 'share',
            message: 'Доля дня — 0 (не было), 0,5 (полдня), 1 (был)',
        },
        {
            title: 'день не в формате ГГГГ-ММ-ДД',
            dto: PlanDaySaveRequestDto,
            plain: { ...day, day: '11.12.2026' },
            property: 'day',
            message: 'День — дата в виде ГГГГ-ММ-ДД, с 2000 по 2100 год',
        },
        {
            title: 'дня нет в календаре',
            dto: PlanDaySaveRequestDto,
            plain: { ...day, day: '2026-02-30' },
            property: 'day',
            message: 'День: такой даты нет',
        },
        {
            title: 'месяц календаря 13-й',
            dto: PlanCalendarRequestDto,
            plain: { ...EDITOR, month: '2026-13', userIds: [25] },
            property: 'month',
            message: 'Месяц — в виде ГГГГ-ММ, с 2000 по 2100 год',
        },
        {
            title: 'конец периода 32-го',
            dto: PlanPeriodRequestDto,
            plain: {
                ...DOMAIN,
                userIds: [25],
                from: '2026-12-01',
                to: '2026-12-32',
            },
            property: 'to',
            message:
                'Конец периода — дата в виде ГГГГ-ММ-ДД, с 2000 по 2100 год',
        },
    ];

    it('за пределом — русский текст, ни одного английского текста class-validator', async () => {
        for (const { title, dto, plain, property, message } of cases) {
            const messages = await messagesOf(dto, plain, property);
            const english = messages.filter(text => /[a-z]/i.test(text));

            // title в ожидании — в отчёте падения видно, какой случай.
            expect({ title, messages }).toEqual({
                title,
                messages: expect.arrayContaining([message]) as unknown,
            });
            expect({ title, english }).toEqual({ title, english: [] });
        }
    });

    it('в пределах — без ошибок (граница включительно)', async () => {
        expect(
            await errorsOf(PlanNormAddRequestDto, {
                ...norm,
                value: PLAN_NORM_VALUE_MAX,
            }),
        ).toEqual([]);
        expect(
            await errorsOf(PlanOverrideSaveRequestDto, {
                ...override,
                value: PLAN_VALUE_MAX,
                comment: 'я'.repeat(PLAN_DAY_TEXT_LIMITS.overrideComment),
            }),
        ).toEqual([]);
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...day,
                comment: 'я'.repeat(PLAN_DAY_TEXT_LIMITS.dayComment),
            }),
        ).toEqual([]);
    });

    it('все тексты — по-русски, числа пределов — из констант', () => {
        for (const text of Object.values(MESSAGES)) {
            expect(text).toMatch(/[а-яё]/i);
            expect(text).not.toMatch(/[a-z]/i);
        }
        expect(MESSAGES.normValueMax).toContain(
            formatPlanNumber(PLAN_NORM_VALUE_MAX),
        );
        expect(MESSAGES.overrideValueMax).toContain(
            formatPlanNumber(PLAN_VALUE_MAX),
        );
        expect(MESSAGES.targetValueMax).toBe('План не больше 2 147 483 647');
        expect(MESSAGES.targetValueMax).toContain(
            formatPlanNumber(PLAN_INT_MAX),
        );
        expect(MESSAGES.dayComment).toContain(
            formatPlanNumber(PLAN_DAY_TEXT_LIMITS.dayComment),
        );
        expect(MESSAGES.overrideComment).toContain(
            formatPlanNumber(PLAN_DAY_TEXT_LIMITS.overrideComment),
        );
    });

    it('число в тексте: тысячи через пробел, дробная часть через запятую', () => {
        expect(formatPlanNumber(2_147_483_647)).toBe('2 147 483 647');
        expect(formatPlanNumber(999_999_999_999.99)).toBe('999 999 999 999,99');
        expect(formatPlanNumber(1000)).toBe('1 000');
        expect(formatPlanNumber(255)).toBe('255');
        expect(formatPlanNumber(0.5)).toBe('0,5');
        expect(formatPlanNumber(0)).toBe('0');
    });

    it('годы в текстах дат — те же, что в шаблонах дня и месяца', () => {
        const { from, to } = PLAN_DATE_YEARS;

        expect(PLAN_DAY_PATTERN.test(`${from}-01-01`)).toBe(true);
        expect(PLAN_DAY_PATTERN.test(`${to}-12-31`)).toBe(true);
        expect(PLAN_DAY_PATTERN.test(`${from - 1}-12-31`)).toBe(false);
        expect(PLAN_DAY_PATTERN.test(`${to + 1}-01-01`)).toBe(false);
        expect(PLAN_MONTH_PATTERN.test(`${from}-01`)).toBe(true);
        expect(PLAN_MONTH_PATTERN.test(`${to}-12`)).toBe(true);
        expect(PLAN_MONTH_PATTERN.test(`${from - 1}-12`)).toBe(false);
        expect(PLAN_MONTH_PATTERN.test(`${to + 1}-01`)).toBe(false);
    });
});
