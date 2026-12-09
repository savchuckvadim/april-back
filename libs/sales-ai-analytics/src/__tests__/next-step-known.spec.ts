import {
    isNextStepDated,
    isNextStepUnknown,
    isNextStepUnknownBy,
    withKnownNextStep,
} from '../model/next-step-known';
import {
    ENDED_BY_CLIENT_REPORT,
    LOST_REPORT,
    REFUSED_LOST_ISSUE_REPORT,
    REFUSED_REPORT,
    STEP_DATED,
    STEP_NO_DATE,
    STEP_NOT_SET,
} from './next-step-known.fixture';

/**
 * Правило «следующий шаг при обрыве связи»: разговор, в разборе которого
 * отмечен обрыв связи (исход «связь прервалась» или такой сбой), у которого
 * шаг не назначен или без даты, для показателей шага «неизвестен». Шаг с
 * датой считается как обычно; без обрыва — как раньше.
 */

describe('isNextStepDated: шаг назначен и с датой', () => {
    it.each([
        ['с датой', STEP_DATED, true],
        ['без даты', STEP_NO_DATE, false],
        ['не назначен', STEP_NOT_SET, false],
        ['пустая дата', { set: true, date: '' }, false],
        ['дата из пробелов', { set: true, date: '   ' }, false],
        ['не прочитан', null, false],
        ['нет поля', undefined, false],
    ])('%s', (_label, step, expected) => {
        expect(isNextStepDated(step)).toBe(expected);
    });
});

describe('isNextStepUnknown: оборванный связью разговор без даты шага', () => {
    it.each([
        ['шаг не назначен', STEP_NOT_SET],
        ['шаг без даты', STEP_NO_DATE],
        ['шаг не прочитан из разбора', null],
        ['нет поля шага', undefined],
    ])('обрыв и %s — неизвестно', (_label, nextStep) => {
        expect(isNextStepUnknown({ nextStep, report: LOST_REPORT })).toBe(true);
    });

    it('обрыв, но шаг назначен с датой — известно, считается как обычно', () => {
        expect(
            isNextStepUnknown({ nextStep: STEP_DATED, report: LOST_REPORT }),
        ).toBe(false);
    });

    it('обрыв только в списке сбоев (исход другой) — то же правило, что у бейджей', () => {
        expect(
            isNextStepUnknown({
                nextStep: STEP_NOT_SET,
                report: REFUSED_LOST_ISSUE_REPORT,
            }),
        ).toBe(true);
        expect(
            isNextStepUnknown({
                nextStep: STEP_NO_DATE,
                report: REFUSED_LOST_ISSUE_REPORT,
            }),
        ).toBe(true);
        expect(
            isNextStepUnknown({
                nextStep: STEP_DATED,
                report: REFUSED_LOST_ISSUE_REPORT,
            }),
        ).toBe(false);
    });

    it.each([
        ['шаг не назначен', STEP_NOT_SET],
        ['шаг без даты', STEP_NO_DATE],
        ['шаг с датой', STEP_DATED],
        ['шаг не прочитан', null],
    ])('обычный разговор (отказ) и %s — известно', (_label, nextStep) => {
        expect(isNextStepUnknown({ nextStep, report: REFUSED_REPORT })).toBe(
            false,
        );
    });

    it.each([
        ['шаг не назначен', STEP_NOT_SET],
        ['шаг без даты', STEP_NO_DATE],
        ['шаг не прочитан', null],
    ])(
        'клиент закончил разговор по своим обстоятельствам (исход «отложено») и %s — неизвестно, как при обрыве',
        (_label, nextStep) => {
            expect(
                isNextStepUnknown({ nextStep, report: ENDED_BY_CLIENT_REPORT }),
            ).toBe(true);
        },
    );

    it('клиент закончил разговор, но шаг с датой — известно; «отложено» без признака — известно', () => {
        expect(
            isNextStepUnknown({
                nextStep: STEP_DATED,
                report: ENDED_BY_CLIENT_REPORT,
            }),
        ).toBe(false);
        expect(
            isNextStepUnknown({
                nextStep: STEP_NOT_SET,
                report: { ...ENDED_BY_CLIENT_REPORT, endedBy: null },
            }),
        ).toBe(false);
    });

    it('нет фактов отчёта или исхода (старый разбор) — известно', () => {
        expect(
            isNextStepUnknown({ nextStep: STEP_NOT_SET, report: null }),
        ).toBe(false);
        expect(isNextStepUnknown({ nextStep: STEP_NOT_SET })).toBe(false);
        expect(
            isNextStepUnknown({
                nextStep: STEP_NOT_SET,
                report: { outcome: null },
            }),
        ).toBe(false);
    });
});

describe('isNextStepUnknownBy: то же правило по готовым признакам', () => {
    it('обрыв без даты — неизвестно; с датой или без обрыва — известно', () => {
        expect(isNextStepUnknownBy(true, false)).toBe(true);
        expect(isNextStepUnknownBy(true, true)).toBe(false);
        expect(isNextStepUnknownBy(false, false)).toBe(false);
        expect(isNextStepUnknownBy(false, true)).toBe(false);
    });
});

describe('withKnownNextStep: строки, по которым судят о шаге', () => {
    it('убирает только неизвестные, порядок и сами строки сохраняются', () => {
        const kept = [
            { id: 'a', nextStep: STEP_NOT_SET, report: REFUSED_REPORT },
            { id: 'b', nextStep: STEP_DATED, report: LOST_REPORT },
            { id: 'c', nextStep: STEP_NO_DATE },
        ];
        const dropped = [
            { id: 'x', nextStep: STEP_NOT_SET, report: LOST_REPORT },
            { id: 'y', nextStep: STEP_NO_DATE, report: LOST_REPORT },
        ];

        const result = withKnownNextStep([
            kept[0],
            dropped[0],
            kept[1],
            dropped[1],
            kept[2],
        ]);

        expect(result).toEqual(kept);
        expect(result[0]).toBe(kept[0]);
    });

    it('без оборванных разговоров — те же строки', () => {
        const rows = [
            { nextStep: STEP_NOT_SET, report: REFUSED_REPORT },
            { nextStep: STEP_DATED },
        ];

        expect(withKnownNextStep(rows)).toEqual(rows);
    });
});
