import { buildAgenda } from '../model/agenda';
import { toAgendaRow, type DatedLiteRow } from '../model/dated-lite-row';
import { assembleQualityFacts } from '../model/quality-facts.assembler';
import { defaultAttentionThresholds } from '../settings/attention-thresholds';
import { datedLiteRow, liteSection } from './dated-lite-row.fixture';
import {
    LOST_REPORT,
    REFUSED_REPORT,
    STEP_DATED,
    STEP_NO_DATE,
    STEP_NOT_SET,
} from './next-step-known.fixture';

/**
 * «Шаг без даты» во «Внимании» и в повестке: оборванный связью разговор без
 * даты шага — «неизвестно» и в долю не входит; с датой — считается как
 * обычно; разговор без обрыва — как раньше.
 */

const THRESHOLDS = defaultAttentionThresholds();

const followup = (id: string, patch: Partial<DatedLiteRow>): DatedLiteRow =>
    datedLiteRow({
        transcriptionId: id,
        callType: 'refine',
        sections: [liteSection('OBJECTIONS', 8), liteSection('CLOSING', 8)],
        ...patch,
    });

describe('assembleQualityFacts: доля «шаг без даты» при обрыве связи', () => {
    const calls = [
        followup('d1', { nextStep: STEP_DATED }),
        followup('n1', { nextStep: STEP_NO_DATE }),
    ];

    it('обычный звонок без даты шага считается как раньше', () => {
        const facts = assembleQualityFacts(
            [...calls, followup('n2', { nextStep: STEP_NO_DATE })],
            THRESHOLDS,
        );

        expect(facts.followup).toMatchObject({
            nextStepSet: 3,
            nextStepNoDate: 2,
            weakCallIds: ['n1', 'n2'],
        });
    });

    it('оборванный разговор без даты шага не меняет ни долю, ни знаменатель, ни слабые звонки', () => {
        const before = assembleQualityFacts(calls, THRESHOLDS).followup;

        const facts = assembleQualityFacts(
            [
                ...calls,
                followup('x1', { nextStep: STEP_NO_DATE, report: LOST_REPORT }),
                followup('x2', { nextStep: STEP_NOT_SET, report: LOST_REPORT }),
            ],
            THRESHOLDS,
        );

        expect(facts.followup.nextStepSet).toBe(before.nextStepSet);
        expect(facts.followup.nextStepNoDate).toBe(before.nextStepNoDate);
        expect(facts.followup.weakCallIds).toEqual(before.weakCallIds);
        // Звонки при этом считаются: n — число звонков доработки.
        expect(facts.followup.n).toBe(before.n + 2);
    });

    it('оборванный разговор с шагом и датой считается как обычный', () => {
        const facts = assembleQualityFacts(
            [
                ...calls,
                followup('x3', { nextStep: STEP_DATED, report: LOST_REPORT }),
            ],
            THRESHOLDS,
        );

        expect(facts.followup).toMatchObject({
            nextStepSet: 3,
            nextStepNoDate: 1,
        });
    });

    it('разговор с другим исходом (отказ) и шагом без даты считается как раньше', () => {
        const facts = assembleQualityFacts(
            [
                ...calls,
                followup('r1', {
                    nextStep: STEP_NO_DATE,
                    report: REFUSED_REPORT,
                }),
            ],
            THRESHOLDS,
        );

        expect(facts.followup).toMatchObject({
            nextStepSet: 3,
            nextStepNoDate: 2,
        });
    });
});

describe('повестка: «следующий шаг без даты» при обрыве связи', () => {
    const itemsOf = (row: DatedLiteRow) => buildAgenda([toAgendaRow(row)]);
    const WITHOUT_DATE = 'Слабая доработка: следующий шаг без даты';

    it('обычный звонок доработки без даты шага попадает в повестку как слабая доработка', () => {
        const items = itemsOf(followup('a', { nextStep: STEP_NO_DATE }));

        expect(items.map(item => [item.kind, item.reason])).toEqual([
            ['weak_followup', WITHOUT_DATE],
        ]);
    });

    it('оборванный связью без даты шага слабой доработкой по этой причине не считается', () => {
        const items = itemsOf(
            followup('b', { nextStep: STEP_NO_DATE, report: LOST_REPORT }),
        );

        expect(items.map(item => item.kind)).not.toContain('weak_followup');
        expect(items.map(item => item.reason)).not.toContain(WITHOUT_DATE);
    });

    it('оборванный связью, но слабый по другой причине, попадает по ней', () => {
        const weak = followup('c', {
            nextStep: STEP_NO_DATE,
            report: LOST_REPORT,
            sections: [liteSection('OBJECTIONS', 8), liteSection('CLOSING', 3)],
        });

        const items = itemsOf(weak);

        expect(items.map(item => item.kind)).toEqual(['weak_followup']);
        expect(items[0].reason).not.toContain('без даты');
    });

    it('оборванный связью с шагом и датой — как обычный: по шагу не слаб', () => {
        const items = itemsOf(
            followup('d', { nextStep: STEP_DATED, report: LOST_REPORT }),
        );

        expect(items.map(item => item.reason)).not.toContain(WITHOUT_DATE);
    });

    it('проекция в строку повестки несёт факты отчёта (исход) без текста', () => {
        const row = followup('e', { report: LOST_REPORT });

        expect(toAgendaRow(row).report).toBe(LOST_REPORT);
    });
});
