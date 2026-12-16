import { Logger } from '@nestjs/common';
import {
    PlanCalendarUnavailableError,
    PlanWorkCalendarService,
} from '../services/plan-work-calendar.service';
import {
    isPlanWorkingDay,
    planPeriodYears,
} from '../domain/plan-calendar.util';

const DOMAIN = 'alfacentr.bitrix24.ru';

const hoursOf = (source: 'portal' | 'fallback', yearHolidays: string[]) => ({
    hours: {
        startHour: 9,
        endHour: 18,
        weekHolidays: [0, 6],
        yearHolidays: new Set(yearHolidays),
        source,
    },
    timezone: 'Asia/Novosibirsk',
});

const ruYear = (year: number, source: 'live' | 'fallback' = 'live') => ({
    year,
    holidays: year === 2026 ? ['2026-01-02', '2026-01-09'] : [],
    workingWeekends: year === 2026 ? ['2026-11-07'] : [],
    shortDays: [],
    source,
});

type FreshRead =
    | { ok: true; settings: Record<string, unknown> }
    | { ok: false; reason: string };

function makeService(
    options: {
        source?: 'portal' | 'fallback';
        ruSource?: 'live' | 'fallback';
        /** Запасной календарь только у этих лет (остальные живые). */
        ruFallbackYears?: number[];
        fresh?: FreshRead;
    } = {},
) {
    const workingHours = {
        resolve: jest
            .fn()
            .mockResolvedValue(
                hoursOf(options.source ?? 'portal', ['01.01', '04.11']),
            ),
        invalidate: jest.fn(),
    };
    const ruCalendar = {
        years: jest.fn((years: number[]) =>
            Promise.resolve(
                years.map(year =>
                    ruYear(
                        year,
                        options.ruFallbackYears?.includes(year)
                            ? 'fallback'
                            : (options.ruSource ?? 'live'),
                    ),
                ),
            ),
        ),
    };
    const settingsGetSafe = jest
        .fn<Promise<FreshRead>, []>()
        .mockResolvedValue(
            options.fresh ?? { ok: false, reason: 'access-denied' },
        );
    const pbx = {
        init: jest
            .fn()
            .mockResolvedValue({ bitrix: { calendar: { settingsGetSafe } } }),
    };
    const service = new PlanWorkCalendarService(
        workingHours as never,
        ruCalendar as never,
        pbx as never,
    );
    const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
    return { service, workingHours, ruCalendar, settingsGetSafe, warn };
}

describe('PlanWorkCalendarService — график портала и переносы РФ', () => {
    afterEach(() => jest.restoreAllMocks());

    it('переносы РФ за годы периода; праздники «01.01» и «04.11» для планов — нерабочие', async () => {
        const mocks = makeService();

        const calendar = await mocks.service.resolve(
            DOMAIN,
            '2026-11-01',
            '2026-11-30',
        );

        expect(mocks.ruCalendar.years).toHaveBeenCalledWith([2026]);
        expect(isPlanWorkingDay(calendar, '2026-11-07')).toBe(true);
        expect(isPlanWorkingDay(calendar, '2026-01-09')).toBe(false);
        expect(isPlanWorkingDay(calendar, '2026-01-01')).toBe(false);
        expect(isPlanWorkingDay(calendar, '2026-11-04')).toBe(false);
        expect(isPlanWorkingDay(calendar, '2026-11-09')).toBe(true);
    });

    it('не строго (отчёт): запасной график и календарь РФ без переносов — как есть', async () => {
        const mocks = makeService({ source: 'fallback', ruSource: 'fallback' });

        await expect(
            mocks.service.resolve(DOMAIN, '2026-11-01', '2026-11-30'),
        ).resolves.toBeDefined();
        expect(mocks.settingsGetSafe).not.toHaveBeenCalled();
    });

    it('строго (зеркало): запасной график в кэше — читается заново; временный сбой — ошибка (задача отложится), не пн–пт', async () => {
        const mocks = makeService({
            source: 'fallback',
            fresh: { ok: false, reason: 'request-failed' },
        });

        await expect(
            mocks.service.resolve(DOMAIN, '2026-11-01', '2026-11-30', {
                strict: true,
            }),
        ).rejects.toBeInstanceOf(PlanCalendarUnavailableError);
        expect(mocks.settingsGetSafe).toHaveBeenCalledTimes(1);
    });

    it('строго: свежее чтение удалось — настоящий график, кэш кронов сброшен', async () => {
        const mocks = makeService({
            source: 'fallback',
            fresh: {
                ok: true,
                settings: {
                    work_time_start: '9',
                    work_time_end: '18',
                    year_holidays: '7.11',
                    week_holidays: ['SU'],
                },
            },
        });

        const calendar = await mocks.service.resolve(
            DOMAIN,
            '2026-11-01',
            '2026-11-30',
            { strict: true },
        );

        expect(mocks.workingHours.invalidate).toHaveBeenCalledWith(DOMAIN);
        expect(isPlanWorkingDay(calendar, '2026-11-14')).toBe(true);
        expect(isPlanWorkingDay(calendar, '2026-11-15')).toBe(false);
    });

    it('строго: календарь РФ только запасной (без переносов) — ошибка', async () => {
        const mocks = makeService({ ruSource: 'fallback' });

        await expect(
            mocks.service.resolve(DOMAIN, '2026-11-01', '2026-11-30', {
                strict: true,
            }),
        ).rejects.toThrow('производственный календарь РФ 2026');
    });

    it('строго: живой календарь РФ обязателен только за годы самого периода (в обход запасного кэша); год дней недели за краем — как есть', async () => {
        const mocks = makeService({ ruFallbackYears: [2027] });

        const calendar = await mocks.service.resolve(
            DOMAIN,
            '2026-12-01',
            '2026-12-31',
            { strict: true },
        );

        expect(planPeriodYears('2026-12-01', '2026-12-31')).toEqual([2026]);
        expect(mocks.ruCalendar.years).toHaveBeenCalledWith([2026], {
            refreshFallback: true,
        });
        expect(mocks.ruCalendar.years).toHaveBeenCalledWith([2027]);
        // 01–06.01 нерабочие и в запасном списке — стык недели не врёт.
        expect(isPlanWorkingDay(calendar, '2026-12-31')).toBe(true);

        const own = makeService({ ruFallbackYears: [2026] });
        await expect(
            own.service.resolve(DOMAIN, '2026-12-01', '2026-12-31', {
                strict: true,
            }),
        ).rejects.toBeInstanceOf(PlanCalendarUnavailableError);
    });

    it('строго: у портала нет календаря навсегда (access-denied / method-not-found) — график по умолчанию, как у отчёта, один warn, без ошибки', async () => {
        for (const reason of ['access-denied', 'method-not-found']) {
            const mocks = makeService({
                source: 'fallback',
                fresh: { ok: false, reason },
            });

            const calendar = await mocks.service.resolve(
                DOMAIN,
                '2026-11-01',
                '2026-11-30',
                { strict: true },
            );
            await mocks.service.resolve(DOMAIN, '2026-10-01', '2026-12-31', {
                strict: true,
            });

            // По умолчанию: пн–пт, праздники РФ (04.11 — нерабочий).
            expect(isPlanWorkingDay(calendar, '2026-11-04')).toBe(false);
            expect(isPlanWorkingDay(calendar, '2026-11-14')).toBe(false);
            expect(isPlanWorkingDay(calendar, '2026-11-09')).toBe(true);
            expect(mocks.warn).toHaveBeenCalledTimes(1);
            expect(String(mocks.warn.mock.calls[0][0])).toContain(reason);
            jest.restoreAllMocks();
        }
    });
});
