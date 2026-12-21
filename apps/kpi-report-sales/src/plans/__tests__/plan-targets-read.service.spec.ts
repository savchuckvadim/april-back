import { Logger } from '@nestjs/common';
import {
    PLAN_INDICATOR_CODES,
    PLAN_INDICATOR_CODE_LIST,
    PLAN_PERIOD_TYPE,
    planIndicatorUfName,
} from '../constants/plan-indicators.const';
import type { PlanPeriodRequest } from '../by-day/services/plan-period.service';
import { PlanTargetsReadService } from '../services/plan-targets-read.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SALES = PLAN_INDICATOR_CODES.sales_count;

/** План по нормам: звонки за квартал (по умолчанию 99.6), продажи — нормы нет. */
const planFor = (callsPlan: number) => (request: PlanPeriodRequest) => ({
    from: request.from,
    to: request.to,
    users: request.userIds.map(userId => ({
        userId,
        values: (request.codes ?? []).map(code => ({
            code,
            plan: code === CALLS ? callsPlan : null,
        })),
    })),
});

function makeService(options: {
    enabled: boolean;
    calcError?: Error;
    callsPlan?: number;
}) {
    const getUsers = jest.fn().mockResolvedValue({
        result: [{ ID: '25', [planIndicatorUfName(CALLS)]: '33' }],
    });
    const pbx = {
        init: jest
            .fn()
            .mockResolvedValue({ bitrix: { user: { get: getUsers } } }),
    };
    const periods = {
        enabled: jest.fn().mockResolvedValue(options.enabled),
        today: jest.fn().mockReturnValue('2026-12-15'),
        calculateEach: jest.fn(
            (_domain: string, requests: readonly PlanPeriodRequest[]) =>
                options.calcError
                    ? Promise.reject(options.calcError)
                    : Promise.resolve(
                          requests.map(planFor(options.callsPlan ?? 99.6)),
                      ),
        ),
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
            ],
        }),
    };
    const service = new PlanTargetsReadService(
        pbx as never,
        periods as never,
        config as never,
    );
    const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
    return { service, pbx, periods, getUsers, warn };
}

const valueOf = (
    targets: Awaited<ReturnType<PlanTargetsReadService['get']>>,
    userId: number,
    code: string,
): number | null | undefined =>
    targets
        .find(user => user.userId === userId)
        ?.values.find(item => item.code === code)?.value;

describe('PlanTargetsReadService — targets/get старого окна', () => {
    afterEach(() => jest.restoreAllMocks());

    it('выключено — поля пользователя одним user.get (как на проде), расчёта нет', async () => {
        const mocks = makeService({ enabled: false });

        const targets = await mocks.service.get(DOMAIN, [25]);

        expect(valueOf(targets, 25, CALLS)).toBe(33);
        expect(mocks.periods.calculateEach).not.toHaveBeenCalled();
    });

    it('включено — план текущего периода задания плана по нормам (как пишет зеркало): квартал целым, без норм — null; полей не читает', async () => {
        const mocks = makeService({ enabled: true });

        const targets = await mocks.service.get(DOMAIN, [25, 25, 31]);

        expect(targets.map(user => user.userId)).toEqual([25, 31]);
        expect(targets[0].values.map(item => item.code)).toEqual([
            ...PLAN_INDICATOR_CODE_LIST,
        ]);
        expect(valueOf(targets, 25, CALLS)).toBe(100);
        expect(valueOf(targets, 31, CALLS)).toBe(100);
        expect(valueOf(targets, 25, SALES)).toBeNull();
        // Все периоды — одним вызовом: перенос и журнал один раз до расчётов.
        expect(mocks.periods.calculateEach).toHaveBeenCalledTimes(1);
        const [, requests] = mocks.periods.calculateEach.mock.calls[0];
        expect(requests).toContainEqual({
            userIds: [25, 31],
            codes: [CALLS],
            from: '2026-10-01',
            to: '2026-12-31',
            normsOnly: true,
        });
        expect(mocks.getUsers).not.toHaveBeenCalled();
    });

    it('включено, расчёт упал — поля пользователя с warn', async () => {
        const mocks = makeService({
            enabled: true,
            calcError: new Error('db down'),
        });

        const targets = await mocks.service.get(DOMAIN, [25]);

        expect(valueOf(targets, 25, CALLS)).toBe(33);
        expect(mocks.warn).toHaveBeenCalledTimes(1);
        expect(String(mocks.warn.mock.calls[0][0])).toContain(
            'отдаются поля пользователя',
        );
    });

    it('включено, план по нормам больше потолка поля (2³¹ − 1) — пусто, warn и тревога; полей не читает', async () => {
        const mocks = makeService({ enabled: true, callsPlan: 3_000_000_000 });

        const targets = await mocks.service.get(DOMAIN, [25]);

        expect(valueOf(targets, 25, CALLS)).toBeNull();
        expect(mocks.getUsers).not.toHaveBeenCalled();
        expect(mocks.warn).toHaveBeenCalledTimes(1);
        const [text, meta] = mocks.warn.mock.calls[0] as [string, unknown];
        expect(text).toContain('больше потолка поля плана пользователя');
        expect(text).toContain(`сотрудник 25, ${CALLS} = 3000000000`);
        expect(meta).toEqual({ telegram: true, domain: DOMAIN });
    });
});
