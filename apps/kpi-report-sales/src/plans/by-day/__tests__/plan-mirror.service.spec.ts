import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    planIndicatorUfName,
} from '../../constants/plan-indicators.const';
import { PlanMirrorScheduler } from '../cron/plan-mirror.scheduler';
import { PlanMirrorService } from '../services/plan-mirror.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SALES = PLAN_INDICATOR_CODES.sales_count;
const NOW = new Date('2026-12-15T06:00:00.000Z');

function makeMirror(options: { failInit?: boolean } = {}) {
    const batchUpdate = jest.fn();
    const callBatch = jest.fn().mockResolvedValue([]);
    const listFields = jest.fn().mockResolvedValue({
        result: Object.values(PLAN_INDICATOR_CODES).map(code => ({
            FIELD_NAME: planIndicatorUfName(code),
        })),
    });
    const bitrix = {
        user: { listFields },
        batch: { user: { update: batchUpdate } },
        api: { callBatchWithConcurrency: callBatch },
    };
    const pbx = {
        init: options.failInit
            ? jest.fn().mockRejectedValue(new Error('portal down'))
            : jest.fn().mockResolvedValue({ bitrix }),
    };
    const periods = {
        today: jest.fn().mockReturnValue('2026-12-15'),
        calculate: jest.fn().mockResolvedValue({
            from: '2026-12-01',
            to: '2026-12-31',
            users: [
                {
                    userId: 25,
                    values: [
                        { code: CALLS, plan: 215 },
                        { code: SALES, plan: null },
                    ],
                },
            ],
        }),
    };
    const repository = {
        requirePortalId: jest.fn().mockResolvedValue(7n),
        personalNormUserIds: jest.fn().mockResolvedValue([25, 40]),
    };
    const config = {
        getConfig: jest.fn().mockResolvedValue({
            version: 1,
            indicators: [
                {
                    code: CALLS,
                    enabled: true,
                    customName: null,
                    periodType: PLAN_PERIOD_TYPE.quarter,
                },
                {
                    code: SALES,
                    enabled: true,
                    customName: null,
                    periodType: PLAN_PERIOD_TYPE.month,
                },
            ],
        }),
    };
    const structure = {
        getStructure: jest.fn().mockResolvedValue({
            salesDepartments: [{ allUsers: [{ ID: '31' }, { ID: '25' }] }],
        }),
    };
    const service = new PlanMirrorService(
        pbx as never,
        periods as never,
        repository as never,
        config as never,
        structure as never,
    );
    return { service, batchUpdate, callBatch, periods, structure, pbx };
}

describe('PlanMirrorService — зеркало в поля пользователя', () => {
    it('пишет месячный план текущего месяца в периоде конфига; нет плана — очищает поле', async () => {
        const mocks = makeMirror();

        const updated = await mocks.service.mirror(
            DOMAIN,
            { userIds: [25] },
            [CALLS, SALES],
            NOW,
        );

        expect(updated).toBe(1);
        expect(mocks.periods.calculate).toHaveBeenCalledWith(DOMAIN, {
            userIds: [25],
            codes: [CALLS, SALES],
            from: '2026-12-01',
            to: '2026-12-31',
        });
        expect(mocks.batchUpdate).toHaveBeenCalledWith('plan_targets_25', 25, {
            [planIndicatorUfName(CALLS)]: 645,
            [planIndicatorUfName(SALES)]: '',
        });
        expect(mocks.callBatch).toHaveBeenCalledWith(1);
    });

    it('ростер нормы «для всех» — отделы продаж и все с личными нормами', async () => {
        const mocks = makeMirror();

        await mocks.service.mirror(DOMAIN, { roster: true }, [CALLS], NOW);

        expect(mocks.periods.calculate).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({ userIds: [25, 31, 40] }),
        );
    });

    it('ошибка Битрикса — 0 и warn, исключение наружу не летит', async () => {
        const mocks = makeMirror({ failInit: true });

        await expect(
            mocks.service.mirror(DOMAIN, { userIds: [25] }, [CALLS], NOW),
        ).resolves.toBe(0);
        expect(mocks.batchUpdate).not.toHaveBeenCalled();
    });

    it('нечего писать (нет сотрудников) — Битрикс не трогается', async () => {
        const mocks = makeMirror();

        await expect(
            mocks.service.mirror(DOMAIN, { userIds: [] }, [CALLS], NOW),
        ).resolves.toBe(0);
        expect(mocks.pbx.init).not.toHaveBeenCalled();
    });
});

describe('PlanMirrorScheduler — зеркало на смене месяца', () => {
    function makeScheduler(claimed: 'OK' | null, written = 3) {
        const client = {
            set: jest.fn().mockResolvedValue(claimed),
            del: jest.fn().mockResolvedValue(1),
        };
        const settings = {
            enabledDomains: jest.fn().mockResolvedValue([DOMAIN]),
        };
        const mirrors = {
            currentMonth: jest.fn().mockReturnValue({
                key: 'm:2026-12',
                from: '2026-12-01',
                to: '2026-12-31',
            }),
            mirror: jest.fn().mockResolvedValue(written),
        };
        const scheduler = new PlanMirrorScheduler(
            settings as never,
            mirrors as never,
            { getClient: () => client } as never,
        );
        return { scheduler, client, mirrors };
    }

    it('месяц ещё не писался — зеркало ростера по всем показателям', async () => {
        const mocks = makeScheduler('OK');

        await expect(mocks.scheduler.refreshAll(NOW)).resolves.toEqual([
            DOMAIN,
        ]);
        expect(mocks.client.set).toHaveBeenCalledWith(
            `kpi-plans:mirror-month:${DOMAIN}:2026-12`,
            '1',
            'EX',
            expect.any(Number),
            'NX',
        );
        expect(mocks.mirrors.mirror).toHaveBeenCalledWith(
            DOMAIN,
            { roster: true },
            expect.arrayContaining(['calls_done', 'sales_count']),
            NOW,
        );
    });

    it('месяц уже записан (или пишет другой экземпляр) — повторно не пишет', async () => {
        const mocks = makeScheduler(null);

        await expect(mocks.scheduler.refreshAll(NOW)).resolves.toEqual([]);
        expect(mocks.mirrors.mirror).not.toHaveBeenCalled();
    });

    it('зеркало никого не записало — отметка снимается, повтор завтра', async () => {
        const mocks = makeScheduler('OK', 0);

        await mocks.scheduler.refreshAll(NOW);

        expect(mocks.client.del).toHaveBeenCalledWith(
            `kpi-plans:mirror-month:${DOMAIN}:2026-12`,
        );
    });
});
