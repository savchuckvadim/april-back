import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PLAN_NORMS_BEGINNING } from '../constants/plan-days.const';
import type { PlanNormRecord } from '../domain/plan-days.types';
import {
    actingNorms,
    actingUserIds,
    replacedByCommon,
    staysPersonalFrom,
    withoutNormOn,
} from '../domain/plan-norm-acting.util';

/*
 * «Сейчас действует» и «кого заменит общая норма» — правилом pickNorm:
 * из последней личной и последней общей (с началом не позже дня)
 * действует начавшая позже, при одной дате — личная.
 */

const PRESENTATIONS = PLAN_INDICATOR_CODES.presentations_done;
const CALLS = PLAN_INDICATOR_CODES.calls_done;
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

describe('сейчас действует (actingNorms)', () => {
    it('перенесённые личные «всегда» и общая «2 в день» с 17.12: у всех — общая; без личной — тоже общая', () => {
        const elena = norm({ id: 'elena', userId: 25 });
        const aida = norm({ id: 'aida', userId: 31 });
        const common = norm({
            id: 'common',
            unit: 'day',
            value: 2,
            validFrom: TODAY,
        });

        expect(actingNorms([elena, aida, common], [25, 31, 40], TODAY)).toEqual(
            [
                {
                    userId: 25,
                    code: PRESENTATIONS,
                    normId: 'common',
                    source: 'common',
                },
                {
                    userId: 31,
                    code: PRESENTATIONS,
                    normId: 'common',
                    source: 'common',
                },
                {
                    userId: 40,
                    code: PRESENTATIONS,
                    normId: 'common',
                    source: 'common',
                },
            ],
        );
    });

    it('личная, начавшаяся позже общей, — личная; нормы нет ни одной — none', () => {
        const common = norm({ id: 'common', validFrom: '2026-12-01' });
        const own = norm({ id: 'own', userId: 25, validFrom: '2026-12-10' });
        const calls = norm({ id: 'calls', userId: 31, code: CALLS });

        expect(actingNorms([common, own, calls], [25, 31], TODAY)).toEqual([
            { userId: 25, code: CALLS, normId: null, source: 'none' },
            { userId: 31, code: CALLS, normId: 'calls', source: 'personal' },
            {
                userId: 25,
                code: PRESENTATIONS,
                normId: 'own',
                source: 'personal',
            },
            {
                userId: 31,
                code: PRESENTATIONS,
                normId: 'common',
                source: 'common',
            },
        ]);
    });

    it('равные даты — личная важнее общей', () => {
        const common = norm({ id: 'common', validFrom: '2026-12-01' });
        const own = norm({ id: 'own', userId: 25, validFrom: '2026-12-01' });

        expect(actingNorms([common, own], [25], TODAY)).toEqual([
            {
                userId: 25,
                code: PRESENTATIONS,
                normId: 'own',
                source: 'personal',
            },
        ]);
    });

    it('будущая общая ещё не действует: действует прежняя личная; без личной — нормы нет', () => {
        const own = norm({ id: 'own', userId: 25 });
        const future = norm({ id: 'future', validFrom: '2027-01-01' });

        expect(actingNorms([own, future], [25, 31], TODAY)).toEqual([
            {
                userId: 25,
                code: PRESENTATIONS,
                normId: 'own',
                source: 'personal',
            },
            { userId: 31, code: PRESENTATIONS, normId: null, source: 'none' },
        ]);
    });

    it('показатели без норм не попадают (у всех было бы «нормы нет»)', () => {
        expect(actingNorms([], [25], TODAY)).toEqual([]);
    });
});

describe('кого заменит общая норма с даты (replacedByCommon)', () => {
    it('личные, начавшиеся раньше даты, — заменит; личную с той же датой и личную позже — нет', () => {
        const old = norm({ id: 'old', userId: 25 });
        const same = norm({ id: 'same', userId: 31, validFrom: '2026-12-01' });
        const later = norm({
            id: 'later',
            userId: 40,
            validFrom: '2026-12-10',
        });

        expect(
            replacedByCommon(
                [later, same, old],
                PRESENTATIONS,
                '2026-12-01',
            ).map(item => item.id),
        ).toEqual(['old']);
    });

    it('у сотрудника уже действует общая (начавшаяся позже его личной) — его личную заменять нечего', () => {
        const own = norm({ id: 'own', userId: 25 });
        const earlier = norm({ id: 'common-11', validFrom: '2026-11-01' });

        expect(
            replacedByCommon([own, earlier], PRESENTATIONS, '2026-12-01'),
        ).toEqual([]);
    });

    it('берёт версию, действовавшую в дату, и только этого показателя', () => {
        const first = norm({ id: 'first', userId: 25, value: 30 });
        const second = norm({
            id: 'second',
            userId: 25,
            value: 40,
            validFrom: '2026-06-01',
        });
        const calls = norm({ id: 'calls', userId: 31, code: CALLS });

        expect(
            replacedByCommon(
                [second, first, calls],
                PRESENTATIONS,
                '2026-12-01',
            ),
        ).toEqual([second]);
    });
});

describe('чьи личные останутся после общей (staysPersonalFrom)', () => {
    it('личные с той же датой и позже, включая будущие, только этого показателя; раньше даты и общие — нет', () => {
        const old = norm({ id: 'old', userId: 25 });
        const same = norm({ id: 'same', userId: 31, validFrom: '2026-12-01' });
        const later = norm({
            id: 'later',
            userId: 25,
            validFrom: '2027-03-01',
        });
        const common = norm({ id: 'common', validFrom: '2027-01-01' });
        const calls = norm({
            id: 'calls',
            userId: 25,
            code: CALLS,
            validFrom: '2027-01-01',
        });

        expect(
            staysPersonalFrom(
                [later, common, calls, same, old],
                PRESENTATIONS,
                '2026-12-01',
            ).map(item => item.id),
        ).toEqual(['later', 'same']);
    });
});

describe('у кого на день нормы нет (withoutNormOn)', () => {
    it('ни личной, ни общей не позже дня — в списке; порядок — как в запросе', () => {
        const own = norm({ userId: 25 });
        const future = norm({ userId: 31, validFrom: '2027-01-01' });

        expect(
            withoutNormOn([own, future], PRESENTATIONS, [40, 31, 25], TODAY),
        ).toEqual([40, 31]);
        expect(
            withoutNormOn(
                [norm({ validFrom: '2026-12-01' })],
                PRESENTATIONS,
                [40, 31],
                TODAY,
            ),
        ).toEqual([]);
    });
});

describe('чьи строки «сейчас действует» (actingUserIds)', () => {
    const inPerimeter = (userId: number): boolean => userId !== 77;

    it('сотрудники продаж в периметре, по возрастанию без повторов', () => {
        expect(actingUserIds([31, 25, 77, 25], inPerimeter, [])).toEqual([
            25, 31,
        ]);
    });

    it('структура не прочиталась — владельцы личных норм в периметре', () => {
        const norms = [
            norm({ userId: 31 }),
            norm({ userId: 77 }),
            norm({ userId: null }),
            norm({ userId: 31 }),
        ];
        expect(actingUserIds(null, inPerimeter, norms)).toEqual([31]);
    });
});
