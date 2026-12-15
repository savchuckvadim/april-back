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
    function makeService(enabled: boolean) {
        const settings = { enabled: jest.fn().mockResolvedValue(enabled) };
        const repository = { requirePortalId: jest.fn().mockResolvedValue(7n) };
        const sync = { ensureSynced: jest.fn().mockResolvedValue(undefined) };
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
            calc as never,
        );
        return { service, settings, repository, sync, calc };
    }

    it('выключено — null после чтения настройки: ни базы, ни сверки, ни расчёта', async () => {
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
        expect(mocks.calc.calculate).not.toHaveBeenCalled();
    });

    it('включено — сначала перенос или сверка полей, потом расчёт', async () => {
        const mocks = makeService(true);

        await mocks.service.calculateIfEnabled(DOMAIN, {
            userIds: [25],
            from: '2026-12-01',
            to: '2026-12-31',
        });

        expect(mocks.sync.ensureSynced).toHaveBeenCalledWith(DOMAIN, 7n);
        expect(mocks.calc.calculate).toHaveBeenCalledWith(DOMAIN, 7n, {
            userIds: [25],
            from: '2026-12-01',
            to: '2026-12-31',
        });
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
});
