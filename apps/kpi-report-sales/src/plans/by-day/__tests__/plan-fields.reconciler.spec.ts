import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    planIndicatorUfName,
} from '../../constants/plan-indicators.const';
import { PlanFieldsReconciler } from '../services/plan-fields.reconciler';
import type { PlanSyncState } from '../services/plan-state.repository';

/** alfacentr — Новосибирск; 15.12.2026 06:00 UTC — 15 декабря по порталу. */
const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;

const STATE: PlanSyncState = {
    importedAt: '2026-11-01T00:00:00.000Z',
    importNorms: 3,
    importUsers: 2,
    reconciledAt: '2026-11-01T00:00:00.000Z',
    reconciledSettingsAt: '2026-11-01T00:00:00.000Z',
};

const monthResult = (plans: Record<number, number | null>) => ({
    from: '',
    to: '',
    users: Object.entries(plans).map(([userId, plan]) => ({
        userId: Number(userId),
        values: [{ code: CALLS, plan }],
    })),
});

function makeReconciler(
    options: {
        mirrorFailedAt?: string | null;
        lastMirrorMonth?: string | null;
        fields?: Record<number, string>;
    } = {},
) {
    const fields = options.fields ?? { 25: '300', 31: '600', 40: '90' };
    const call = jest.fn().mockResolvedValue({
        result: Object.entries(fields).map(([id, value]) => ({
            ID: id,
            [planIndicatorUfName(CALLS)]: value,
        })),
    });
    const pbx = {
        init: jest.fn().mockResolvedValue({ bitrix: { api: { call } } }),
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
    const repository = {
        listNorms: jest.fn().mockResolvedValue([]),
        createNorms: jest.fn((_portal: bigint, drafts: unknown[]) =>
            Promise.resolve(drafts.length),
        ),
    };
    const states = {
        readMirror: jest.fn().mockResolvedValue({
            lastMirrorMonth: options.lastMirrorMonth ?? null,
            mirrorFailedAt: options.mirrorFailedAt ?? null,
        }),
    };
    // Текущий месяц: у 25 норма 100/мес (поле 300 на квартал), у 31 — 150.
    // Прошлый месяц зеркала: у 31 — 200 (поле 600).
    const calc = {
        calculate: jest.fn(
            (_d: string, _p: bigint, request: { from: string }) =>
                Promise.resolve(
                    request.from === '2026-12-01'
                        ? monthResult({ 25: 100, 31: 150, 40: null })
                        : monthResult({ 25: 100, 31: 200, 40: null }),
                ),
        ),
    };
    const reconciler = new PlanFieldsReconciler(
        pbx as never,
        config as never,
        repository as never,
        states as never,
        calc as never,
    );
    const run = (force = false) =>
        reconciler.reconcile({
            domain: DOMAIN,
            portalId: 7n,
            state: STATE,
            editorUserId: null,
            force,
            onPage: () => Promise.resolve(),
        });
    return { run, repository, calc, pbx };
}

describe('PlanFieldsReconciler — сверка полей с нормами после выключения', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(
            new Date('2026-12-15T06:00:00.000Z'),
        );
    });
    afterEach(() => jest.useRealTimers());

    it('поле, не равное зеркалу ни за текущий, ни за прошлый месяц зеркала, — личная норма с начала месяца', async () => {
        const mocks = makeReconciler({ lastMirrorMonth: '2026-11' });

        const next = await mocks.run();

        // 25: 300 = 100×3 (текущий) — в порядке; 31: 600 = 200×3 (месяц
        // зеркала) — в порядке; 40: 90, а нормы нет — меняли в обход норм.
        expect(mocks.repository.createNorms.mock.calls[0][1]).toEqual([
            {
                userId: 40,
                code: CALLS,
                unit: 'month',
                value: 30,
                validFrom: '2026-12-01',
                createdBy: null,
            },
        ]);
        expect(mocks.calc.calculate).toHaveBeenCalledWith(
            DOMAIN,
            7n,
            expect.objectContaining({ normsOnly: true, from: '2026-11-01' }),
        );
        expect(next.reconciledAt).not.toBe(STATE.reconciledAt);
    });

    it('без месяца зеркала поле прошлого месяца считается изменённым', async () => {
        const mocks = makeReconciler();

        await mocks.run();

        const drafts = mocks.repository.createNorms.mock.calls[0][1] as {
            userId: number;
        }[];
        expect(drafts.map(draft => draft.userId)).toEqual([31, 40]);
    });

    it('запись зеркала не удалась после прошлой сверки — сам ничего не создаёт, вручную — сверяет', async () => {
        const failed = makeReconciler({
            mirrorFailedAt: '2026-12-10T00:00:00.000Z',
        });

        await expect(failed.run()).resolves.toBe(STATE);
        expect(failed.pbx.init).not.toHaveBeenCalled();
        expect(failed.repository.createNorms).not.toHaveBeenCalled();

        await failed.run(true);
        expect(failed.repository.createNorms).toHaveBeenCalled();
    });
});
