import {
    answer,
    evaluateStability,
    point,
    pointOf,
    unstableAnswer,
    withPoints,
} from './methodology-stability.fixture';

const agreed = answer('cold.agreed', 'done');
const notAgreed = answer('cold.agreed', 'missed');

/**
 * Применимость, которую решает код (`applicable`, 04.12.2026): граница
 * «не сделано / неприменимо» по статусам других пунктов.
 */
describe('методика: применимость пункта — правка статуса', () => {
    it('requiredWhenDone выполнен + «не применимо» — «пропущен» и gated', () => {
        const result = evaluateStability([
            answer('deal.kplus', 'done'),
            answer('deal.price_vs', 'not_applicable'),
        ]);
        expect(pointOf(result, 'deal.price_vs')).toMatchObject({
            status: 'missed',
            gated: true,
        });
    });

    it('onlyWhenDone не выполнен + «пропущен» — «не применимо» без цитаты и времени, gated', () => {
        const result = evaluateStability([
            notAgreed,
            answer('cold.system', 'missed', { quote: 'А что у вас сейчас?' }),
        ]);
        expect(pointOf(result, 'cold.system')).toMatchObject({
            status: 'not_applicable',
            quote: null,
            startSec: null,
            endSec: null,
            gated: true,
        });
    });

    it('notWhenDone сработал + «пропущен» — «не применимо»', () => {
        const result = evaluateStability([
            answer('deal.reach', 'done'),
            answer('deal.next_date', 'missed'),
        ]);
        expect(pointOf(result, 'deal.next_date')).toMatchObject({
            status: 'not_applicable',
            gated: true,
        });
    });

    it('«неприменим» сильнее «обязателен»', () => {
        const methodology = withPoints(
            point('pres.both', {
                applicable: {
                    onlyWhenDone: ['cold.agreed'],
                    requiredWhenDone: ['deal.kplus'],
                },
            }),
        );
        const kplus = answer('deal.kplus', 'done');
        const asNa = evaluateStability(
            [notAgreed, kplus, answer('pres.both', 'not_applicable')],
            { methodology },
        );
        expect(pointOf(asNa, 'pres.both')?.status).toBe('not_applicable');
        expect(pointOf(asNa, 'pres.both')).not.toHaveProperty('gated');
        const asMissed = evaluateStability(
            [notAgreed, kplus, answer('pres.both', 'missed')],
            { methodology },
        );
        expect(pointOf(asMissed, 'pres.both')).toMatchObject({
            status: 'not_applicable',
            gated: true,
        });
    });

    it('только notWhenDone, не сработал + «не применимо» — без изменений', () => {
        const result = evaluateStability([
            answer('deal.reach', 'missed'),
            answer('deal.next_date', 'not_applicable'),
        ]);
        expect(pointOf(result, 'deal.next_date')?.status).toBe(
            'not_applicable',
        );
        expect(pointOf(result, 'deal.next_date')).not.toHaveProperty('gated');
    });

    it('только onlyWhenDone, выполнен + «не применимо» — без изменений', () => {
        const methodology = withPoints(
            point('pres.only', {
                applicable: { onlyWhenDone: ['cold.agreed'] },
            }),
        );
        const result = evaluateStability(
            [agreed, answer('pres.only', 'not_applicable')],
            { methodology },
        );
        expect(pointOf(result, 'pres.only')?.status).toBe('not_applicable');
        expect(pointOf(result, 'pres.only')).not.toHaveProperty('gated');
    });

    it('статус совпал с выводом — без изменений и без gated', () => {
        const result = evaluateStability([
            agreed,
            answer('cold.system', 'missed'),
        ]);
        expect(pointOf(result, 'cold.system')?.status).toBe('missed');
        expect(pointOf(result, 'cold.system')).not.toHaveProperty('gated');
    });

    it('«выполнен» не меняется ни при каком выводе', () => {
        const inapplicable = evaluateStability([
            notAgreed,
            answer('cold.system', 'done'),
            answer('deal.reach', 'done'),
            answer('deal.next_date', 'done'),
        ]);
        expect(pointOf(inapplicable, 'cold.system')?.status).toBe('done');
        expect(pointOf(inapplicable, 'deal.next_date')?.status).toBe('done');
        expect(pointOf(inapplicable, 'cold.system')).not.toHaveProperty(
            'gated',
        );
    });

    it('исключённый пункт стал «не применимо» по условию — пометка взаимоисключения снимается', () => {
        const methodology = {
            ...withPoints(),
            checkpoints: withPoints().checkpoints.map(checkpoint =>
                checkpoint.code === 'deal.decision'
                    ? {
                          ...checkpoint,
                          applicable: { onlyWhenDone: ['cold.agreed'] },
                      }
                    : checkpoint,
            ),
        };
        const result = evaluateStability(
            [
                notAgreed,
                answer('deal.decision', 'done'),
                answer('deal.err.feedback', 'done'),
            ],
            { methodology },
        );
        expect(pointOf(result, 'deal.decision')).toMatchObject({
            status: 'not_applicable',
            gated: true,
        });
        expect(pointOf(result, 'deal.decision')).not.toHaveProperty(
            'excludedBy',
        );
    });
});

describe('методика: применимость пункта — вывода нет или пункт защищён', () => {
    it('пункт условия спорный — вывода нет', () => {
        const disputes = {
            'cold.agreed': ['quote_not_found' as const],
            'deal.kplus': ['wrong_speaker' as const],
        };
        const result = evaluateStability(
            [
                agreed,
                answer('cold.system', 'missed'),
                answer('deal.kplus', 'done'),
                answer('deal.price_vs', 'not_applicable'),
            ],
            { disputes },
        );
        expect(pointOf(result, 'cold.system')?.status).toBe('missed');
        expect(pointOf(result, 'deal.price_vs')?.status).toBe('not_applicable');
        expect(pointOf(result, 'deal.price_vs')).not.toHaveProperty('gated');
    });

    it('«обязателен» не выводится, когда у пункта onlyWhenDone или notWhenDone вердикт неизвестен', () => {
        const methodology = withPoints(
            point('pres.doubt', {
                applicable: {
                    notWhenDone: ['deal.reach'],
                    requiredWhenDone: ['deal.kplus'],
                },
            }),
        );
        const result = evaluateStability(
            [
                answer('deal.reach', 'done'),
                answer('deal.kplus', 'done'),
                answer('pres.doubt', 'not_applicable'),
            ],
            {
                methodology,
                disputes: { 'deal.reach': ['quote_not_found'] },
            },
        );
        expect(pointOf(result, 'pres.doubt')?.status).toBe('not_applicable');
        expect(pointOf(result, 'pres.doubt')).not.toHaveProperty('gated');
    });

    it('пункт не проверен из-за сбоя запроса — без изменений', () => {
        const result = evaluateStability([answer('deal.kplus', 'done')], {
            groupsUnchecked: ['default'],
        });
        expect(pointOf(result, 'deal.price_vs')).toMatchObject({
            status: 'not_applicable',
            unchecked: true,
        });
        expect(pointOf(result, 'deal.price_vs')).not.toHaveProperty('gated');
    });

    it('исключённый пункт в onlyWhenDone — условие не выполнено', () => {
        const methodology = withPoints(
            point('pres.after_decision', {
                applicable: { onlyWhenDone: ['deal.decision'] },
            }),
        );
        const result = evaluateStability(
            [
                answer('deal.decision', 'done'),
                answer('deal.err.feedback', 'done'),
                answer('pres.after_decision', 'missed'),
            ],
            { methodology },
        );
        expect(pointOf(result, 'pres.after_decision')).toMatchObject({
            status: 'not_applicable',
            gated: true,
        });
    });

    it('страховка обрыва связи сильнее: пункт о конце разговора не становится «пропущен»', () => {
        for (const status of ['missed', 'not_applicable'] as const) {
            const result = evaluateStability(
                [agreed, answer('deal.summary', status)],
                { connectionLost: true },
            );
            expect(pointOf(result, 'deal.summary')?.status).toBe(
                'not_applicable',
            );
            expect(pointOf(result, 'deal.summary')).not.toHaveProperty('gated');
        }
        const intact = evaluateStability([
            agreed,
            answer('deal.summary', 'not_applicable'),
        ]);
        expect(pointOf(intact, 'deal.summary')).toMatchObject({
            status: 'missed',
            gated: true,
        });
    });
});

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
