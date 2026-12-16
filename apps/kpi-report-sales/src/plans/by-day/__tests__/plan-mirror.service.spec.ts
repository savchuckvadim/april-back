import { Logger } from '@nestjs/common';
import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    planIndicatorUfName,
} from '../../constants/plan-indicators.const';
import type { PlanPeriodRequest } from '../services/plan-calc.service';
import {
    PlanMirrorBusyError,
    PlanMirrorService,
} from '../services/plan-mirror.service';
import { PlanCalendarUnavailableError } from '../services/plan-work-calendar.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SALES = PLAN_INDICATOR_CODES.sales_count;
const NOW = new Date('2026-11-16T06:00:00.000Z');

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

/** План периода по нормам: звонки (квартал) и продажи (месяц). */
function planFor(request: PlanPeriodRequest) {
    const isQuarter = request.from === '2026-10-01';
    return {
        from: request.from,
        to: request.to,
        users: request.userIds.map(userId => ({
            userId,
            values: (request.codes ?? []).map(code => ({
                code,
                plan:
                    code === CALLS && isQuarter
                        ? 99.99
                        : code === SALES
                          ? 5
                          : null,
            })),
        })),
    };
}

function makeMirror(
    options: {
        lock?: boolean;
        batchError?: boolean;
        calendarDown?: boolean | 'quarter';
        dbDown?: 'quarter';
        extend?: boolean;
    } = {},
) {
    const order: string[] = [];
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
            // 25: звонки в поле 33 (квартал по нормам — 100) — переписать;
            // продажи 5 совпадают — не трогать.
            userRow(25, true, { [CALLS]: '33', [SALES]: '5' }),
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
    const calc = {
        calculateStrict: jest.fn(
            (_domain: string, _portal: bigint, request: PlanPeriodRequest) => {
                order.push('calc');
                const quarter = request.from === '2026-10-01';
                if (
                    options.calendarDown === true ||
                    (options.calendarDown === 'quarter' && quarter)
                ) {
                    return Promise.reject(
                        new PlanCalendarUnavailableError(
                            'календарь недоступен',
                        ),
                    );
                }
                if (options.dbDown === 'quarter' && quarter) {
                    return Promise.reject(new Error('db down'));
                }
                return Promise.resolve(planFor(request));
            },
        ),
    };
    const repository = {
        requirePortalId: jest.fn().mockResolvedValue(7n),
    };
    const roster = { rosterOf: jest.fn().mockResolvedValue([25, 31, 40]) };
    const sync = {
        ensureSynced: jest.fn(() => {
            order.push('sync');
            return Promise.resolve();
        }),
    };
    const journal = {
        applyHeld: jest.fn(() => {
            order.push('journal');
            return Promise.resolve(0);
        }),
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
    const locks = {
        acquire: jest
            .fn()
            .mockResolvedValue(
                options.lock === false ? null : { key: 'k', token: 't' },
            ),
        extendOrFail: jest.fn(() =>
            options.extend === false
                ? Promise.reject(new Error('замок потерян'))
                : Promise.resolve(),
        ),
        release: jest.fn().mockResolvedValue(undefined),
    };
    const service = new PlanMirrorService(
        pbx as never,
        calc as never,
        repository as never,
        sync as never,
        journal as never,
        config as never,
        roster as never,
        locks as never,
    );
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    return {
        service,
        batchUpdate,
        callBatch,
        calc,
        locks,
        journal,
        roster,
        order,
    };
}

describe('PlanMirrorService — зеркало в поля пользователя', () => {
    it('под замком: перенос, журнал, затем расчёт; квартал по нормам 99.99 → 100, только отличия и активные', async () => {
        const mocks = makeMirror();

        const outcome = await mocks.service.mirror(DOMAIN, NOW);

        expect(mocks.order.slice(0, 2)).toEqual(['sync', 'journal']);
        expect(mocks.journal.applyHeld).toHaveBeenCalledWith(DOMAIN, 7n);
        expect(outcome).toEqual({ updated: 1, fields: 1 });
        // Ростер — PlanRosterService (отделы продаж и все с личными нормами).
        expect(mocks.roster.rosterOf).toHaveBeenCalledWith(DOMAIN, 7n);
        expect(mocks.calc.calculateStrict).toHaveBeenCalledWith(DOMAIN, 7n, {
            userIds: [25, 31, 40],
            codes: [CALLS],
            from: '2026-10-01',
            to: '2026-12-31',
            normsOnly: true,
        });
        expect(mocks.calc.calculateStrict).toHaveBeenCalledWith(
            DOMAIN,
            7n,
            expect.objectContaining({
                from: '2026-11-01',
                to: '2026-11-30',
                codes: expect.arrayContaining([SALES]) as unknown,
            }),
        );
        expect(mocks.batchUpdate).toHaveBeenCalledTimes(1);
        expect(mocks.batchUpdate).toHaveBeenCalledWith('plan_targets_25', 25, {
            [planIndicatorUfName(CALLS)]: 100,
        });
        expect(mocks.callBatch).toHaveBeenCalledWith(1, { strict: true });
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('ошибка команды батча (result_error) — сбой, а не тихо недописанное поле; замок снят', async () => {
        const mocks = makeMirror({ batchError: true });

        await expect(mocks.service.mirror(DOMAIN, NOW)).rejects.toThrow(
            'Битрикс не вернул',
        );
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('календарь не подвёл только квартал — месяц (продажи) посчитан и не мешает, квартал — PlanCalendarUnavailableError после записи', async () => {
        const mocks = makeMirror({ calendarDown: 'quarter' });

        await expect(mocks.service.mirror(DOMAIN, NOW)).rejects.toBeInstanceOf(
            PlanCalendarUnavailableError,
        );
        // Продажи 5 в поле уже 5 — писать нечего, но расчёт месяца прошёл,
        // а звонки (квартал) не тронуты.
        expect(mocks.calc.calculateStrict).toHaveBeenCalledTimes(2);
        expect(mocks.batchUpdate).not.toHaveBeenCalled();
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('сбой одного периода не роняет запись остальных: квартал посчитан и записан, упавший месяц — ошибка (повтор)', async () => {
        const mocks = makeMirror({ dbDown: 'quarter' });

        await expect(mocks.service.mirror(DOMAIN, NOW)).rejects.toThrow(
            'db down',
        );
        expect(mocks.batchUpdate).not.toHaveBeenCalled();

        const month = makeMirror();
        month.calc.calculateStrict.mockImplementation(
            (_d: string, _p: bigint, request: PlanPeriodRequest) =>
                request.from === '2026-11-01'
                    ? Promise.reject(new Error('db down'))
                    : Promise.resolve(planFor(request)),
        );
        await expect(month.service.mirror(DOMAIN, NOW)).rejects.toThrow(
            'db down',
        );
        // Квартал (звонки 99.99 → 100) записан, хотя месяц упал.
        expect(month.batchUpdate).toHaveBeenCalledWith('plan_targets_25', 25, {
            [planIndicatorUfName(CALLS)]: 100,
        });
    });

    it('сбой календаря портала или РФ — ошибка календаря, в поля ничего не пишется', async () => {
        const mocks = makeMirror({ calendarDown: true });

        await expect(mocks.service.mirror(DOMAIN, NOW)).rejects.toBeInstanceOf(
            PlanCalendarUnavailableError,
        );
        expect(mocks.batchUpdate).not.toHaveBeenCalled();
        expect(mocks.callBatch).not.toHaveBeenCalled();
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('замок не продлился перед записью — сбой, поля не пишутся', async () => {
        const mocks = makeMirror({ extend: false });

        await expect(mocks.service.mirror(DOMAIN, NOW)).rejects.toThrow(
            'замок потерян',
        );
        expect(mocks.callBatch).not.toHaveBeenCalled();
    });

    it('замок портала занят — PlanMirrorBusyError (задача отложится), ни журнала, ни расчёта', async () => {
        const mocks = makeMirror({ lock: false });

        await expect(mocks.service.mirror(DOMAIN, NOW)).rejects.toBeInstanceOf(
            PlanMirrorBusyError,
        );
        expect(mocks.journal.applyHeld).not.toHaveBeenCalled();
        expect(mocks.calc.calculateStrict).not.toHaveBeenCalled();
    });

    it('план по нормам больше потолка integer-поля — не пишется, warn и тревога; остальное записано', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const mocks = makeMirror();
        mocks.calc.calculateStrict.mockImplementation(
            (_d: string, _p: bigint, request: PlanPeriodRequest) => {
                const plan = planFor(request);
                return Promise.resolve({
                    ...plan,
                    users: plan.users.map(user => ({
                        ...user,
                        values: user.values.map(item =>
                            item.code === SALES
                                ? { ...item, plan: 3_000_000_000 }
                                : item,
                        ),
                    })),
                });
            },
        );

        await expect(mocks.service.mirror(DOMAIN, NOW)).resolves.toEqual({
            updated: 1,
            fields: 1,
        });

        expect(mocks.batchUpdate).toHaveBeenCalledWith('plan_targets_25', 25, {
            [planIndicatorUfName(CALLS)]: 100,
        });
        const alerts = warn.mock.calls.filter(
            call => (call[1] as { telegram?: boolean })?.telegram === true,
        );
        expect(alerts).toHaveLength(1);
        expect(String(alerts[0][0])).toContain(
            `сотрудник 25, ${SALES} = 3000000000`,
        );
        // Уволенный (40) в тревогу не попадает — ему зеркало и не пишет.
        expect(String(alerts[0][0])).not.toContain('сотрудник 40');
        warn.mockRestore();
    });
});
