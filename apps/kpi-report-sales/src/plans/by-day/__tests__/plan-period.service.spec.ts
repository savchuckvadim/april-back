import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PlanPeriodService } from '../services/plan-period.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;

function makeService(options: { enabled?: boolean; cached?: unknown } = {}) {
    const settings = {
        enabled: jest.fn().mockResolvedValue(options.enabled ?? true),
    };
    const order: string[] = [];
    const data = {
        norms: [
            {
                id: 'n1',
                userId: null,
                code: CALLS,
                unit: 'month',
                value: 230,
                validFrom: '2000-01-01',
                createdAt: 1,
                createdBy: null,
            },
        ],
        days: [],
        overrides: [],
    };
    const repository = {
        requirePortalId: jest.fn().mockResolvedValue(7n),
        loadPeriod: jest.fn(() => {
            order.push('db');
            return Promise.resolve(data);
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
    const workingHours = {
        resolve: jest.fn().mockResolvedValue({
            hours: { weekHolidays: [0, 6], yearHolidays: new Set<string>() },
            timezone: 'Asia/Novosibirsk',
        }),
    };
    const legacyImport = { ensureImported: jest.fn().mockResolvedValue(null) };
    const service = new PlanPeriodService(
        settings as never,
        repository as never,
        cache as never,
        workingHours as never,
        legacyImport as never,
    );
    return {
        service,
        settings,
        repository,
        cache,
        workingHours,
        legacyImport,
        order,
    };
}

describe('PlanPeriodService', () => {
    it('выключено — null после чтения настройки: ни базы, ни графика, ни переноса', async () => {
        const mocks = makeService({ enabled: false });

        const result = await mocks.service.calculateIfEnabled(DOMAIN, {
            userIds: [25],
            from: '2026-12-01',
            to: '2026-12-31',
        });

        expect(result).toBeNull();
        expect(mocks.repository.requirePortalId).not.toHaveBeenCalled();
        expect(mocks.repository.loadPeriod).not.toHaveBeenCalled();
        expect(mocks.workingHours.resolve).not.toHaveBeenCalled();
        expect(mocks.legacyImport.ensureImported).not.toHaveBeenCalled();
    });

    it('включено — перенос полей проверен, план посчитан и положен в кэш; ключ взят до чтения базы', async () => {
        const mocks = makeService();

        const result = await mocks.service.calculateIfEnabled(DOMAIN, {
            userIds: [25, 25],
            codes: [CALLS],
            from: '2026-12-01',
            to: '2026-12-31',
        });

        expect(mocks.legacyImport.ensureImported).toHaveBeenCalledWith(
            DOMAIN,
            7n,
        );
        expect(result?.users).toEqual([
            { userId: 25, values: [{ code: CALLS, plan: 230 }] },
        ]);
        expect(mocks.order).toEqual(['key', 'db']);
        expect(mocks.cache.set).toHaveBeenCalledWith('kpi-plans:key', result);
        expect(mocks.repository.loadPeriod).toHaveBeenCalledWith(7n, {
            userIds: [25],
            codes: [CALLS],
            from: '2026-12-01',
            to: '2026-12-31',
        });
    });

    it('кэш — без базы и графика', async () => {
        const cached = { from: '2026-12-01', to: '2026-12-31', users: [] };
        const mocks = makeService({ cached });

        const result = await mocks.service.calculate(DOMAIN, {
            userIds: [25],
            from: '2026-12-01',
            to: '2026-12-31',
        });

        expect(result).toBe(cached);
        expect(mocks.repository.loadPeriod).not.toHaveBeenCalled();
        expect(mocks.workingHours.resolve).not.toHaveBeenCalled();
    });

    it('пустой запрос (нет сотрудников, перевёрнутый период) — пусто без запросов', async () => {
        const mocks = makeService();

        const result = await mocks.service.calculate(DOMAIN, {
            userIds: [],
            from: '2026-12-01',
            to: '2026-12-31',
        });

        expect(result.users).toEqual([]);
        expect(mocks.repository.requirePortalId).not.toHaveBeenCalled();
    });
});
