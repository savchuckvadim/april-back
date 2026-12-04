import {
    answer,
    evaluateStability,
    pointOf,
    unstableAnswer,
} from './methodology-stability.fixture';

const agreed = answer('cold.agreed', 'done');
const notAgreed = answer('cold.agreed', 'missed');

/**
 * Применимость неустойчивого пункта (04.12.2026): ответы попыток
 * разошлись только между «не сделано» и «неприменимо» — статус ставит
 * условие. Вынесено из methodology-applicability.spec по лимиту файла.
 */
describe('методика: применимость неустойчивого пункта', () => {
    it('без голосов «выполнен» и с выводом — статус по выводу, неустойчивость снята, голоса остались', () => {
        const votes = { missed: 1, not_applicable: 1 };
        const required = evaluateStability([
            agreed,
            unstableAnswer('cold.system', 'not_applicable', votes),
        ]);
        expect(pointOf(required, 'cold.system')).toMatchObject({
            status: 'missed',
            gated: true,
            votes,
        });
        expect(pointOf(required, 'cold.system')).not.toHaveProperty('unstable');
        expect(required.methodology).not.toHaveProperty('checkpointsUnstable');

        const inapplicable = evaluateStability([
            notAgreed,
            unstableAnswer('cold.system', 'missed', votes),
        ]);
        expect(pointOf(inapplicable, 'cold.system')).toMatchObject({
            status: 'not_applicable',
            quote: null,
            gated: true,
            votes,
        });
        expect(pointOf(inapplicable, 'cold.system')).not.toHaveProperty(
            'unstable',
        );
    });

    it('с голосом «выполнен» — без изменений', () => {
        const result = evaluateStability([
            agreed,
            unstableAnswer('cold.system', 'not_applicable', {
                done: 1,
                not_applicable: 1,
            }),
        ]);
        expect(pointOf(result, 'cold.system')).toMatchObject({
            status: 'not_applicable',
            unstable: true,
        });
        expect(pointOf(result, 'cold.system')).not.toHaveProperty('gated');
    });

    it('без вывода — остаётся неустойчивым', () => {
        const result = evaluateStability([
            unstableAnswer('deal.price_vs', 'missed', {
                missed: 1,
                not_applicable: 1,
            }),
            answer('deal.kplus', 'missed'),
        ]);
        expect(pointOf(result, 'deal.price_vs')).toMatchObject({
            unstable: true,
        });
        expect(result.methodology?.checkpointsUnstable).toBe(1);
    });
});
