import { scoringCapRulesFor } from '../model/scoring-caps-next-step';
import { applyScoringCaps } from '../model/scoring-caps';
import type { AnalysisSection } from '../model/sections.util';
import type { AiScoringCapRule } from '../settings/ai-settings.types';
import {
    LOST_REPORT,
    REFUSED_REPORT,
    STEP_DATED,
    STEP_NO_DATE,
    STEP_NOT_SET,
} from './next-step-known.fixture';

/**
 * Потолки оценок и следующий шаг при обрыве связи: правило по факту шага к
 * оборванному разговору без даты шага не применяется (ни потолка, ни пометки
 * «правило не применилось»); остальные правила и обычные звонки — как раньше.
 */

const rule = (
    ruleCode: string,
    condition: string,
    flag = ruleCode,
): AiScoringCapRule => ({
    ruleCode,
    condition,
    section: 'CLOSING',
    maxScore: 5,
    flag,
});

const NOT_SET = rule('closing-without-next-step', 'nextStep.set = false');
const NO_DATE = rule('closing-without-date', 'nextStep.date = null');
const SHORT = rule('closing-short-call', 'durationSec < 300');
const BAD = rule('closing-unreadable', 'нет даты следующего шага');
const RULES = [NOT_SET, NO_DATE, SHORT, BAD];

const closing = (score: number): AnalysisSection => ({
    section: 'CLOSING',
    relevance: 90,
    score,
    asWas: null,
    alternatives: [],
});

describe('scoringCapRulesFor: правила потолков, применимые к звонку', () => {
    it.each([
        ['обычный звонок без шага', { nextStep: STEP_NOT_SET }],
        [
            'другой исход, шаг без даты',
            { nextStep: STEP_NO_DATE, report: REFUSED_REPORT },
        ],
        [
            'оборванный, но шаг с датой',
            { nextStep: STEP_DATED, report: LOST_REPORT },
        ],
    ])('%s — тот же массив правил', (_label, row) => {
        expect(scoringCapRulesFor(RULES, row)).toBe(RULES);
    });

    it.each([
        ['шаг не назначен', STEP_NOT_SET],
        ['шаг без даты', STEP_NO_DATE],
    ])(
        'оборванный, %s — правила по фактам шага убраны, остальные остались',
        (_label, nextStep) => {
            const rules = scoringCapRulesFor(RULES, {
                nextStep,
                report: LOST_REPORT,
            });

            expect(rules).toEqual([SHORT, BAD]);
        },
    );
});

describe('потолки на оборванном звонке', () => {
    const sections = [closing(8)];
    const facts = { 'nextStep.set': false, 'nextStep.date': null };

    it('обычный звонок без шага: потолок срезает закрытие', () => {
        const result = applyScoringCaps(
            sections,
            scoringCapRulesFor([NOT_SET], { nextStep: STEP_NOT_SET }),
            facts,
        );

        expect(result.sections[0].score).toBe(5);
        expect(result.flags).toEqual(['closing-without-next-step']);
    });

    it('оборванный без шага: закрытие не режется, пометки «не применилось» нет', () => {
        const result = applyScoringCaps(
            sections,
            scoringCapRulesFor([NOT_SET, NO_DATE], {
                nextStep: STEP_NOT_SET,
                report: LOST_REPORT,
            }),
            facts,
        );

        expect(result.sections[0].score).toBe(8);
        expect(result.flags).toEqual([]);
        expect(result.applied).toEqual([]);
        expect(result.skipped).toEqual([]);
    });

    it('оборванный: правило не по шагу (короткий звонок) работает как раньше', () => {
        const result = applyScoringCaps(
            sections,
            scoringCapRulesFor([NOT_SET, SHORT], {
                nextStep: STEP_NOT_SET,
                report: LOST_REPORT,
            }),
            { ...facts, durationSec: 120 },
        );

        expect(result.sections[0].score).toBe(5);
        expect(result.flags).toEqual(['closing-short-call']);
    });

    it('оборванный: нечитаемое условие по-прежнему попадает в skipped', () => {
        const result = applyScoringCaps(
            sections,
            scoringCapRulesFor([NOT_SET, BAD], {
                nextStep: STEP_NOT_SET,
                report: LOST_REPORT,
            }),
            facts,
        );

        expect(result.skipped).toEqual([
            { ruleCode: 'closing-unreadable', reason: 'bad-condition' },
        ]);
    });
});
