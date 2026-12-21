import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PLAN_NORMS_BEGINNING } from '../constants/plan-days.const';
import type { PlanNormRecord } from '../domain/plan-days.types';
import {
    normStatuses,
    type PlanNormState,
} from '../domain/plan-norm-status.util';

/*
 * Состояние версий норм на сегодня портала. Личная версия, которую сегодня
 * перекрывает общая норма показателя (начала действовать позже личной и не
 * позже сегодня; при одной дате начала важнее личная — правило pickNorm),
 * — overridden с датой начала общей. Общая норма остаётся active: она
 * адресована всем.
 */

const PRESENTATIONS = PLAN_INDICATOR_CODES.presentations_done;
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const USER = 25;
const TODAY = '2026-12-17';

let seq = 0;
const norm = (overrides: Partial<PlanNormRecord>): PlanNormRecord => {
    seq += 1;
    return {
        id: `n${seq}`,
        userId: null,
        code: PRESENTATIONS,
        unit: 'month',
        value: 30,
        validFrom: PLAN_NORMS_BEGINNING,
        createdAt: seq,
        createdBy: null,
        ...overrides,
    };
};

const statesOf = (
    norms: PlanNormRecord[],
    today = TODAY,
): Record<string, PlanNormState> =>
    Object.fromEntries(normStatuses(norms, today));

const active: PlanNormState = { status: 'active', overriddenFrom: null };
const future: PlanNormState = { status: 'future', overriddenFrom: null };
const superseded: PlanNormState = {
    status: 'superseded',
    overriddenFrom: null,
};
const overridden = (from: string): PlanNormState => ({
    status: 'overridden',
    overriddenFrom: from,
});

describe('состояние версий норм: перекрытие личной общей нормой', () => {
    it('перенесённая «всегда» + общая с сегодняшней даты — личная перекрыта с этой даты, общая действует', () => {
        const personal = norm({ id: 'personal', userId: USER });
        const common = norm({
            id: 'common',
            unit: 'day',
            value: 2,
            validFrom: TODAY,
        });

        expect(statesOf([personal, common])).toEqual({
            personal: overridden(TODAY),
            common: active,
        });
    });

    it('перенесённая «всегда» + общая с прошлой даты — перекрыта с даты общей', () => {
        const states = statesOf([
            norm({ id: 'personal', userId: USER }),
            norm({ id: 'common', validFrom: '2026-12-01' }),
        ]);

        expect(states.personal).toEqual(overridden('2026-12-01'));
        expect(states.common).toEqual(active);
    });

    it('перекрывает действующая общая: дата — её начала, а не прежней общей', () => {
        const states = statesOf([
            norm({ id: 'personal', userId: USER }),
            norm({ id: 'old-common', validFrom: '2026-06-01' }),
            norm({ id: 'common', validFrom: '2026-12-01' }),
        ]);

        expect(states.personal).toEqual(overridden('2026-12-01'));
        expect(states['old-common']).toEqual(superseded);
        expect(states.common).toEqual(active);
    });

    it('общая с будущей даты — личная действует, общая future', () => {
        expect(
            statesOf([
                norm({ id: 'personal', userId: USER }),
                norm({ id: 'common', validFrom: '2027-01-01' }),
            ]),
        ).toEqual({ personal: active, common: future });
    });

    it('личная с той же датой, что общая, — действует (при равной дате важнее личная)', () => {
        expect(
            statesOf([
                norm({ id: 'common', validFrom: '2026-12-01' }),
                norm({ id: 'personal', userId: USER, validFrom: '2026-12-01' }),
            ]),
        ).toEqual({ personal: active, common: active });
    });

    it('личная позже общей — действует; общая тоже действует (для всех)', () => {
        expect(
            statesOf([
                norm({ id: 'common', validFrom: '2026-12-01' }),
                norm({ id: 'personal', userId: USER, validFrom: '2026-12-10' }),
            ]),
        ).toEqual({ personal: active, common: active });
    });

    it('общая другого показателя личную не перекрывает', () => {
        expect(
            statesOf([
                norm({ id: 'personal', userId: USER }),
                norm({ id: 'calls', code: CALLS, validFrom: '2026-12-01' }),
            ]),
        ).toEqual({ personal: active, calls: active });
    });

    it('прошлые и будущие личные версии не перекрываются — только действующая', () => {
        expect(
            statesOf([
                norm({ id: 'old', userId: USER }),
                norm({ id: 'mine', userId: USER, validFrom: '2026-11-01' }),
                norm({ id: 'next', userId: USER, validFrom: '2027-01-01' }),
                norm({ id: 'common', validFrom: '2026-12-01' }),
            ]),
        ).toEqual({
            old: superseded,
            mine: overridden('2026-12-01'),
            next: future,
            common: active,
        });
    });
});

describe('состояние версий норм: история адресата', () => {
    it('действует последняя начавшаяся, старые — история, будущая — future; адресаты раздельно', () => {
        const base = { code: CALLS, unit: 'month' as const, value: 1 };
        expect(
            statesOf(
                [
                    norm({ ...base, id: 'old', createdAt: 1 }),
                    norm({
                        ...base,
                        id: 'current',
                        validFrom: '2026-12-01',
                        createdAt: 2,
                    }),
                    norm({
                        ...base,
                        id: 'next',
                        validFrom: '2027-01-01',
                        createdAt: 3,
                    }),
                    norm({
                        ...base,
                        id: 'mine',
                        userId: USER,
                        validFrom: '2026-01-01',
                        createdAt: 4,
                    }),
                ],
                '2026-12-15',
            ),
        ).toEqual({
            old: superseded,
            current: active,
            next: future,
            mine: overridden('2026-12-01'),
        });
    });

    it('одна дата начала у двух версий адресата — действует созданная позже', () => {
        expect(
            statesOf([
                norm({ id: 'late', validFrom: '2026-12-01', createdAt: 20 }),
                norm({ id: 'early', validFrom: '2026-12-01', createdAt: 10 }),
            ]),
        ).toEqual({ late: active, early: superseded });
    });
});
