import { Logger } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PlanCalcService } from '../services/plan-calc.service';
import { PlanPeriodService } from '../services/plan-period.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;

const NORM = {
    id: 'n1',
    userId: null,
    code: CALLS,
    unit: 'month',
    value: 230,
    validFrom: '2000-01-01',
    createdAt: 1,
    createdBy: null,
};

function makeCalc(options: { cached?: unknown } = {}) {
    const order: string[] = [];
    const repository = {
        loadPeriod: jest.fn(() => {
            order.push('db');
            return Promise.resolve({
                norms: [NORM],
                days: [
                    {
                        userId: 25,
                        day: '2026-12-07',
                        share: 0,
                        reason: null,
                        comment: null,
                        updatedBy: null,
                        updatedAt: null,
                    },
                ],
                overrides: [],
            });
        }),
    };
    const cache = {
        keyFor: jest.fn(() => {
            order.push('key');
            return Promise.resolve('kpi-plans:key');
        }),
        get: jest.fn().mockResolvedValue(options.cached ?? null),
        set: jest.fn().mockResolvedValue(undefined),
    };
    const calendars = {
        resolve: jest.fn().mockResolvedValue({
            weekHolidays: [0, 6],
            yearHolidays: new Set<string>(),
        }),
    };
    const calc = new PlanCalcService(
        repository as never,
        cache as never,
        calendars as never,
    );
    return { calc, repository, cache, calendars, order };
}

describe('PlanCalcService — расчёт с кэшем', () => {
    it('ключ кэша берётся до чтения базы; результат кладётся в кэш', async () => {
        const mocks = makeCalc();

        const result = await mocks.calc.calculate(DOMAIN, 7n, {
            userIds: [25, 25],
            codes: [CALLS],
            from: '2026-12-01',
            to: '2026-12-31',
        });

        expect(mocks.order).toEqual(['key', 'db']);
        expect(result.users).toEqual([
            { userId: 25, values: [{ code: CALLS, plan: 220 }] },
        ]);
        expect(mocks.cache.set).toHaveBeenCalledWith('kpi-plans:key', result);
    });

    it('только по нормам: доли дня и правки не учитываются (план зеркала)', async () => {
        const mocks = makeCalc();

        const result = await mocks.calc.calculate(DOMAIN, 7n, {
            userIds: [25],
            codes: [CALLS],
            from: '2026-12-01',
            to: '2026-12-31',
            normsOnly: true,
        });

        expect(result.users[0].values[0].plan).toBe(230);
    });

    it('кэш — без базы и календаря', async () => {
        const cached = { from: '2026-12-01', to: '2026-12-31', users: [] };
        const mocks = makeCalc({ cached });

        await expect(
            mocks.calc.calculate(DOMAIN, 7n, {
                userIds: [25],
                from: '2026-12-01',
                to: '2026-12-31',
            }),
        ).resolves.toBe(cached);
        expect(mocks.repository.loadPeriod).not.toHaveBeenCalled();
        expect(mocks.calendars.resolve).not.toHaveBeenCalled();
    });

    it('строгий расчёт (зеркало): без кэша, календарь — строгий', async () => {
        const mocks = makeCalc();

        const result = await mocks.calc.calculateStrict(DOMAIN, 7n, {
            userIds: [25],
            codes: [CALLS],
            from: '2026-12-01',
            to: '2026-12-31',
            normsOnly: true,
        });

        expect(result.users[0].values[0].plan).toBe(230);
        expect(mocks.cache.keyFor).not.toHaveBeenCalled();
        expect(mocks.cache.set).not.toHaveBeenCalled();
        expect(mocks.calendars.resolve).toHaveBeenCalledWith(
            DOMAIN,
            '2026-12-01',
            '2026-12-31',
            { strict: true },
        );
    });

    it('большой ответ с разбивкой по дням (больше 20 тыс. ячеек) не кэшируется', async () => {
        const mocks = makeCalc();
        const userIds = Array.from({ length: 70 }, (_, index) => index + 1);

        await mocks.calc.calculate(DOMAIN, 7n, {
            userIds,
            from: '2026-01-01',
            to: '2026-01-31',
            byDay: true,
        });

        expect(mocks.cache.keyFor).not.toHaveBeenCalled();
        expect(mocks.cache.set).toHaveBeenCalledWith(null, expect.anything());
    });
});

describe('PlanPeriodService — точка входа плана', () => {
    function makeService(enabled: boolean, journalError?: Error) {
        const settings = { enabled: jest.fn().mockResolvedValue(enabled) };
        const repository = { requirePortalId: jest.fn().mockResolvedValue(7n) };
        const order: string[] = [];
        const sync = {
            ensureSynced: jest.fn(() => {
                order.push('sync');
                return Promise.resolve();
            }),
        };
        const journal = {
            applyPending: jest.fn(() => {
                order.push('journal');
                return journalError
                    ? Promise.reject(journalError)
                    : Promise.resolve(0);
            }),
        };
        const calc = {
            calculate: jest.fn().mockResolvedValue({
                from: '2026-12-01',
                to: '2026-12-31',
                users: [],
            }),
        };
        const service = new PlanPeriodService(
            settings as never,
            repository as never,
            sync as never,
            journal as never,
            calc as never,
        );
        return { service, settings, repository, sync, journal, calc, order };
    }

    it('выключено — null после чтения настройки: ни базы, ни переноса, ни журнала, ни расчёта', async () => {
        const mocks = makeService(false);

        await expect(
            mocks.service.calculateIfEnabled(DOMAIN, {
                userIds: [25],
                from: '2026-12-01',
                to: '2026-12-31',
            }),
        ).resolves.toBeNull();
        expect(mocks.repository.requirePortalId).not.toHaveBeenCalled();
        expect(mocks.sync.ensureSynced).not.toHaveBeenCalled();
        expect(mocks.journal.applyPending).not.toHaveBeenCalled();
        expect(mocks.calc.calculate).not.toHaveBeenCalled();
    });

    it('включено — сначала первый перенос, затем журнал старых сохранений, потом расчёт', async () => {
        const mocks = makeService(true);

        await mocks.service.calculateIfEnabled(DOMAIN, {
            userIds: [25],
            from: '2026-12-01',
            to: '2026-12-31',
        });

        expect(mocks.sync.ensureSynced).toHaveBeenCalledWith(DOMAIN, 7n);
        expect(mocks.journal.applyPending).toHaveBeenCalledWith(DOMAIN, 7n);
        expect(mocks.order).toEqual(['sync', 'journal']);
        expect(mocks.calc.calculate).toHaveBeenCalledWith(DOMAIN, 7n, {
            userIds: [25],
            from: '2026-12-01',
            to: '2026-12-31',
        });
    });

    it('несколько периодов (старое окно планов) — перенос и журнал один раз до всех расчётов', async () => {
        const mocks = makeService(true);
        const month = {
            userIds: [25],
            from: '2026-12-01',
            to: '2026-12-31',
            normsOnly: true,
        };
        const quarter = { ...month, from: '2026-10-01' };

        const results = await mocks.service.calculateEach(DOMAIN, [
            month,
            quarter,
        ]);

        expect(results).toHaveLength(2);
        expect(mocks.sync.ensureSynced).toHaveBeenCalledTimes(1);
        expect(mocks.journal.applyPending).toHaveBeenCalledTimes(1);
        expect(mocks.calc.calculate.mock.calls).toEqual([
            [DOMAIN, 7n, month],
            [DOMAIN, 7n, quarter],
        ]);
        expect(
            mocks.calc.calculate.mock.invocationCallOrder[0],
        ).toBeGreaterThan(
            mocks.journal.applyPending.mock.invocationCallOrder[0],
        );

        await expect(mocks.service.calculateEach(DOMAIN, [])).resolves.toEqual(
            [],
        );
        expect(mocks.repository.requirePortalId).toHaveBeenCalledTimes(1);
    });

    it('пустой запрос — пусто без запросов', async () => {
        const mocks = makeService(true);

        const result = await mocks.service.calculate(DOMAIN, {
            userIds: [],
            from: '2026-12-01',
            to: '2026-12-31',
        });

        expect(result.users).toEqual([]);
        expect(mocks.repository.requirePortalId).not.toHaveBeenCalled();
    });

    it('журнал портал не ломает: сбой применения — расчёт без журнала, warn и тревога, не 500', async () => {
        const mocks = makeService(true, new Error('deadlock'));
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);

        await expect(
            mocks.service.calculate(DOMAIN, {
                userIds: [25],
                from: '2026-12-01',
                to: '2026-12-31',
            }),
        ).resolves.toEqual({ from: '2026-12-01', to: '2026-12-31', users: [] });
        expect(mocks.calc.calculate).toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][1]).toEqual({
            telegram: true,
            domain: DOMAIN,
        });
        warn.mockRestore();
    });
});
