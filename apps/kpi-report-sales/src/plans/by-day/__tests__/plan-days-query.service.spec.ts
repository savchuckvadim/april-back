import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import type { PlanPerimeter } from '../../domain/plan-perimeter.util';
import type { PlanNormRecord } from '../domain/plan-days.types';
import { PlanDaysQueryService } from '../services/plan-days-query.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;

/** Руководитель ОП: свои — 25 и 31. */
const OP_PERIMETER: PlanPerimeter = {
    userIds: new Set([25, 31, 447]),
    allSales: false,
};

const norm = (id: string, userId: number | null): PlanNormRecord => ({
    id,
    userId,
    code: CALLS,
    unit: 'month',
    value: 100,
    validFrom: '2026-01-01',
    createdAt: 0,
    createdBy: null,
});

function makeService(sales: number[] | null = [25, 31, 40, 77]) {
    const periods = {
        enabled: jest.fn().mockResolvedValue(true),
        today: jest.fn().mockReturnValue('2026-12-16'),
        portalReady: jest.fn().mockResolvedValue(7n),
        calculateDetailed: jest.fn().mockResolvedValue({
            result: { from: '2026-12-01', to: '2026-12-31', users: [] },
            data: { norms: [], days: [], overrides: [] },
            calendar: { weekHolidays: [0, 6], yearHolidays: new Set() },
        }),
    };
    const repository = {
        listNorms: jest
            .fn()
            .mockResolvedValue([
                norm('own', 25),
                norm('foreign', 77),
                norm('common', null),
            ]),
    };
    const roster = {
        salesUserIdsOrNull: jest.fn().mockResolvedValue(sales),
    };
    const service = new PlanDaysQueryService(
        periods as never,
        repository as never,
        {} as never,
        roster as never,
    );
    return { service, periods, repository, roster };
}

describe('PlanDaysQueryService — нормы и календарь не перечитывают настройку', () => {
    it('календарь: только сотрудники периметра, настройка не читается (её прочитала ручка)', async () => {
        const { service, periods } = makeService();

        const calendar = await service.calendar(
            {
                domain: DOMAIN,
                requesterUserId: '447',
                month: '2026-12',
                userIds: [77, 25, 31],
            },
            OP_PERIMETER,
        );

        expect(calendar.enabled).toBe(true);
        expect(periods.calculateDetailed).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({
                userIds: [25, 31],
                from: '2026-12-01',
                to: '2026-12-31',
            }),
        );
        expect(periods.enabled).not.toHaveBeenCalled();
    });

    it('нормы: личные — только периметра, «для всех» — всем; настройка не читается', async () => {
        const { service, periods } = makeService();

        const list = await service.listNorms(DOMAIN, OP_PERIMETER);

        expect(list.enabled).toBe(true);
        expect(list.norms.map(item => item.id).sort()).toEqual([
            'common',
            'own',
        ]);
        expect(periods.enabled).not.toHaveBeenCalled();
    });

    it('сейчас действует: сотрудники продаж периметра (чужие и не из продаж — нет); своя личная, остальным — общая', async () => {
        const { service, roster } = makeService();

        const list = await service.listNorms(DOMAIN, OP_PERIMETER);

        expect(roster.salesUserIdsOrNull).toHaveBeenCalledWith(DOMAIN);
        expect(list.acting).toEqual([
            { userId: 25, code: CALLS, normId: 'own', source: 'personal' },
            { userId: 31, code: CALLS, normId: 'common', source: 'common' },
        ]);
    });

    it('сейчас действует: структура не прочиталась — те, у кого личные нормы в периметре; список норм не падает', async () => {
        const { service } = makeService(null);

        const list = await service.listNorms(DOMAIN, OP_PERIMETER);

        expect(list.acting).toEqual([
            { userId: 25, code: CALLS, normId: 'own', source: 'personal' },
        ]);
        expect(list.norms).toHaveLength(2);
    });

    it('ответы «выключено» — без базы, расчёта и права', () => {
        const { service, periods, repository } = makeService();

        expect(service.disabledNorms(DOMAIN)).toMatchObject({
            enabled: false,
            today: '2026-12-16',
            norms: [],
            acting: [],
        });
        expect(service.disabledCalendar('2026-12')).toMatchObject({
            enabled: false,
            month: '2026-12',
            users: [],
        });
        expect(periods.portalReady).not.toHaveBeenCalled();
        expect(periods.calculateDetailed).not.toHaveBeenCalled();
        expect(repository.listNorms).not.toHaveBeenCalled();
    });
});
