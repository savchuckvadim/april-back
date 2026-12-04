import { isVerdictUnknown } from '../methodology-checkpoints';
import type { Methodology } from '../methodology.types';
import {
    STABILITY_METHODOLOGY,
    answer,
    evaluateStability,
    pointOf,
    unstableAnswer,
} from './methodology-stability.fixture';

/** Та же методика с целью по пункту deal.decision и ограничителем на нём. */
const WITH_GOAL: Methodology = {
    ...STABILITY_METHODOLOGY,
    caps: [
        {
            code: 'cap.decision',
            title: 'договорился о решении',
            when: [{ op: 'checkpoint_done', checkpoint: 'deal.decision' }],
            target: 'total',
            max: 5,
        },
    ],
    goals: [
        {
            types: ['presentation'],
            title: 'Цель звонка',
            levels: [
                { code: 'min', title: 'Минимум', checkpoint: 'deal.decision' },
            ],
        },
    ],
};

const unstableDecision = unstableAnswer('deal.decision', 'done', {
    done: 1,
    missed: 1,
});

/**
 * Неустойчивый пункт (ответы модели разошлись) — неизвестный вердикт,
 * наравне со спорным (04.12.2026): всё, что опирается на isVerdictUnknown,
 * получает это без отдельного кода.
 */
describe('методика: неустойчивый пункт — вердикт неизвестен', () => {
    it('isVerdictUnknown считает неустойчивость неизвестным вердиктом', () => {
        expect(isVerdictUnknown({ unstable: true })).toBe(true);
        expect(isVerdictUnknown({})).toBe(false);
    });

    it('пункт несёт unstable и голоса; не засчитан и не штрафует; число неустойчивых — в итоге', () => {
        const result = evaluateStability([unstableDecision]);
        expect(pointOf(result, 'deal.decision')).toMatchObject({
            status: 'done',
            unstable: true,
            votes: { done: 1, missed: 1 },
        });
        expect(result.methodology).toMatchObject({
            checkpointsUnstable: 1,
            checkpointsDone: 0,
        });
        const known = evaluateStability([answer('deal.decision', 'done')]);
        expect(known.methodology).not.toHaveProperty('checkpointsUnstable');
    });

    it('пункт-правило от неустойчивого — «не применимо» и «не оценено из-за спорного»', () => {
        const result = evaluateStability([unstableDecision]);
        expect(pointOf(result, 'rule.decision')).toMatchObject({
            status: 'not_applicable',
            dependsOnDisputed: true,
        });
    });

    it('ограничитель по неустойчивому пункту не срабатывает', () => {
        const unstable = evaluateStability([unstableDecision], {
            methodology: WITH_GOAL,
        });
        expect(unstable.capsTriggered).toEqual([]);
        const known = evaluateStability([answer('deal.decision', 'done')], {
            methodology: WITH_GOAL,
        });
        expect(known.capsTriggered.map(cap => cap.code)).toEqual([
            'cap.decision',
        ]);
    });

    it('блок цели: критерий от неустойчивого пункта — «не определить» (met: null)', () => {
        const result = evaluateStability(
            [
                unstableAnswer('deal.decision', 'missed', {
                    missed: 1,
                    not_applicable: 1,
                }),
            ],
            { methodology: WITH_GOAL },
        );
        expect(result.methodology?.goal).toEqual({
            title: 'Цель звонка',
            achieved: null,
            levels: [
                {
                    code: 'min',
                    title: 'Минимум',
                    achieved: null,
                    criteria: [{ checkpoint: 'deal.decision', met: null }],
                    met: 0,
                    total: 1,
                },
            ],
            mainFailure: null,
        });
    });
});
