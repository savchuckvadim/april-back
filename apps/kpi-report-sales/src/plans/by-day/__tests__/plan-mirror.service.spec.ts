import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    planIndicatorUfName,
} from '../../constants/plan-indicators.const';
import {
    PlanMirrorBusyError,
    PlanMirrorService,
} from '../services/plan-mirror.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SALES = PLAN_INDICATOR_CODES.sales_count;
const OFFERS = PLAN_INDICATOR_CODES.offers_sent;
const NOW = new Date('2026-12-15T06:00:00.000Z');

/** Строка user.get: id, активен, значения полей по кодам. */
const userRow = (
    id: number,
    active: boolean,
    values: Partial<Record<string, string>>,
) => ({
    ID: String(id),
    ACTIVE: active,
    ...Object.fromEntries(
        Object.entries(values).map(([code, value]) => [
            planIndicatorUfName(code as never),
            value,
        ]),
    ),
});

function makeMirror(options: { lock?: boolean; batchError?: boolean } = {}) {
    const batchUpdate = jest.fn();
    const callBatch = jest.fn().mockResolvedValue([
        options.batchError
            ? {
                  result: {},
                  result_error: { plan_targets_25: { error: 'X' } },
              }
            : { result: { plan_targets_25: true }, result_error: [] },
    ]);
    const call = jest.fn().mockResolvedValue({
        result: [
            // 25: звонки в поле 600 (норма даёт 645) — переписать; продажи 5
            // совпадают — не трогать.
            userRow(25, true, { [CALLS]: '600', [SALES]: '5' }),
            // 40 уволен — не трогать.
            userRow(40, false, { [CALLS]: '1' }),
        ],
    });
    const listFields = jest.fn().mockResolvedValue({
        result: Object.values(PLAN_INDICATOR_CODES).map(code => ({
            FIELD_NAME: planIndicatorUfName(code),
        })),
    });
    const bitrix = {
        api: { call, callBatchWithConcurrency: callBatch },
        user: { listFields },
        batch: { user: { update: batchUpdate } },
    };
    const pbx = { init: jest.fn().mockResolvedValue({ bitrix }) };
    const periods = {
        today: jest.fn().mockReturnValue('2026-12-15'),
        portalReady: jest.fn().mockResolvedValue(7n),
    };
    const calc = {
        calculate: jest.fn().mockResolvedValue({
            from: '2026-12-01',
            to: '2026-12-31',
            users: [
                {
                    userId: 25,
                    values: [
                        { code: CALLS, plan: 215 },
                        { code: SALES, plan: 5 },
                        { code: OFFERS, plan: null },
                    ],
                },
                { userId: 40, values: [{ code: CALLS, plan: 100 }] },
            ],
        }),
    };
    const repository = {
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
    const locks = {
        acquire: jest
            .fn()
            .mockResolvedValue(
                options.lock === false ? null : { key: 'k', token: 't' },
            ),
        release: jest.fn().mockResolvedValue(undefined),
    };
    const service = new PlanMirrorService(
        pbx as never,
        periods as never,
        calc as never,
        repository as never,
        config as never,
        structure as never,
        locks as never,
    );
    return { service, batchUpdate, callBatch, calc, periods, locks, call };
}

describe('PlanMirrorService — зеркало в поля пользователя', () => {
    it('месячный план по нормам целым числом, только отличия, только активные, коды без нормы не трогаются', async () => {
        const mocks = makeMirror();

        const outcome = await mocks.service.mirror(
            DOMAIN,
            [25, 40],
            [CALLS, SALES, OFFERS],
            NOW,
        );

        expect(outcome).toEqual({ month: '2026-12', updated: 1 });
        expect(mocks.periods.portalReady).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.calc.calculate).toHaveBeenCalledWith(DOMAIN, 7n, {
            userIds: [25, 40],
            codes: [CALLS, SALES, OFFERS],
            from: '2026-12-01',
            to: '2026-12-31',
            normsOnly: true,
        });
        expect(mocks.batchUpdate).toHaveBeenCalledTimes(1);
        expect(mocks.batchUpdate).toHaveBeenCalledWith('plan_targets_25', 25, {
            [planIndicatorUfName(CALLS)]: 645,
        });
        expect(mocks.callBatch).toHaveBeenCalledWith(1, { strict: true });
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('ростер: отделы продаж и все с личными нормами', async () => {
        const mocks = makeMirror();

        await mocks.service.mirror(DOMAIN, null, [CALLS], NOW);

        expect(mocks.calc.calculate).toHaveBeenCalledWith(
            DOMAIN,
            7n,
            expect.objectContaining({ userIds: [25, 31, 40] }),
        );
    });

    it('ошибка команды батча (result_error) — сбой, а не тихо недописанное поле; замок снят', async () => {
        const mocks = makeMirror({ batchError: true });

        await expect(
            mocks.service.mirror(DOMAIN, [25], [CALLS], NOW),
        ).rejects.toThrow('Битрикс не вернул');
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('замок портала занят — PlanMirrorBusyError (задача повторится), ничего не считается', async () => {
        const mocks = makeMirror({ lock: false });

        await expect(
            mocks.service.mirror(DOMAIN, [25], [CALLS], NOW),
        ).rejects.toBeInstanceOf(PlanMirrorBusyError);
        expect(mocks.calc.calculate).not.toHaveBeenCalled();
    });

    it('отличий нет — Битрикс не пишется', async () => {
        const mocks = makeMirror();
        mocks.calc.calculate.mockResolvedValueOnce({
            from: '2026-12-01',
            to: '2026-12-31',
            users: [{ userId: 25, values: [{ code: SALES, plan: 5 }] }],
        });

        const outcome = await mocks.service.mirror(DOMAIN, [25], [SALES], NOW);

        expect(outcome.updated).toBe(0);
        expect(mocks.batchUpdate).not.toHaveBeenCalled();
    });
});
