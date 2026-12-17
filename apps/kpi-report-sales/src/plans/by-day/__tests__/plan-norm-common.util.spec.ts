import { ConflictException } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PLAN_NORMS_BEGINNING } from '../constants/plan-days.const';
import type { PlanNormRecord } from '../domain/plan-days.types';
import { pickNorm, normTimeline } from '../domain/plan-norm-select.util';
import {
    commonNormDrafts,
    commonNormPreview,
    type PlanCommonNormInput,
} from '../domain/plan-norm-common.util';

/*
 * Одна норма для всех с исключениями: общая с даты и личные-исключения с
 * той же датой — значение и срок той личной, что действовала в эту дату
 * (при равной дате личная важнее — исключение сохраняется).
 */

const PRESENTATIONS = PLAN_INDICATOR_CODES.presentations_done;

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

const INPUT: PlanCommonNormInput = {
    code: PRESENTATIONS,
    unit: 'day',
    value: 2,
    validFrom: '2026-12-01',
    keepUserIds: [],
    editorUserId: 447,
};

const NORMS = [
    norm({ id: 'elena', userId: 25 }),
    norm({ id: 'aida', userId: 31, unit: 'week', value: 8 }),
];

describe('одна норма для всех — черновики (commonNormDrafts)', () => {
    it('без исключений — одна общая версия с даты', () => {
        expect(commonNormDrafts(NORMS, INPUT)).toEqual([
            {
                userId: null,
                code: PRESENTATIONS,
                unit: 'day',
                value: 2,
                validFrom: '2026-12-01',
                createdBy: 447,
            },
        ]);
    });

    it('исключение — личная с той же датой и тем же значением и сроком, что действовали; после записи у него действует своя', () => {
        const drafts = commonNormDrafts(NORMS, {
            ...INPUT,
            keepUserIds: [31],
        });

        expect(drafts[1]).toEqual({
            userId: 31,
            code: PRESENTATIONS,
            unit: 'week',
            value: 8,
            validFrom: '2026-12-01',
            createdBy: 447,
        });
        const written = [
            ...NORMS,
            ...drafts.map((draft, index) =>
                norm({ ...draft, id: `new-${index}`, createdAt: 1000 }),
            ),
        ];
        const today = '2026-12-17';
        expect(
            pickNorm(normTimeline(written, 31, PRESENTATIONS), today)?.value,
        ).toBe(8);
        expect(
            pickNorm(normTimeline(written, 25, PRESENTATIONS), today)?.id,
        ).toBe('new-0');
    });

    it('у исключения заменять нечего (нет личной или личная с той же датой) — 409 на всё, в тексте — кто', () => {
        const same = norm({ userId: 40, validFrom: '2026-12-01' });

        const run = (): unknown =>
            commonNormDrafts([...NORMS, same], {
                ...INPUT,
                keepUserIds: [31, 40, 99],
            });

        expect(run).toThrow(ConflictException);
        expect(run).toThrow('40, 99');
        expect(run).toThrow('01.12.2026');
    });
});

describe('предпросмотр (commonNormPreview)', () => {
    const inPerimeter = (userId: number): boolean => userId !== 77;
    const norms = [
        ...NORMS,
        norm({ id: 'fired', userId: 90 }),
        norm({ id: 'foreign', userId: 77 }),
    ];

    it('поимённо — сотрудники продаж в периметре; уволенные и вне периметра — числом', () => {
        const preview = commonNormPreview(
            norms,
            PRESENTATIONS,
            '2026-12-01',
            [25, 31, 77],
            inPerimeter,
        );

        expect(preview.listed.map(item => item.id)).toEqual(['elena', 'aida']);
        expect(preview.others).toBe(2);
    });

    it('структура не прочиталась — поимённо все в периметре', () => {
        const preview = commonNormPreview(
            norms,
            PRESENTATIONS,
            '2026-12-01',
            null,
            inPerimeter,
        );

        expect(preview.listed.map(item => item.id)).toEqual([
            'elena',
            'aida',
            'fired',
        ]);
        expect(preview.others).toBe(1);
    });
});
