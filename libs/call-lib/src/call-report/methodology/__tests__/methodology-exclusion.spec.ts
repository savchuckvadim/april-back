import {
    answer,
    evaluateStability,
    pointOf,
    unstableAnswer,
} from './methodology-stability.fixture';

const decisionDone = answer('deal.decision', 'done', {
    quote: 'Позвоню в четверг, чтобы узнать решение',
});
const feedbackDone = answer('deal.err.feedback', 'done');

/**
 * Взаимоисключение (`excludedBy`, 04.12.2026): пункт не может быть
 * «сделан», когда найдена одна из перечисленных ошибок с известным
 * вердиктом.
 */
describe('методика: взаимоисключение пунктов', () => {
    it('«выполнен» + ошибка «допущена» с известным вердиктом — «пропущен» без цитаты, код ошибки записан', () => {
        const result = evaluateStability([decisionDone, feedbackDone]);
        const decision = pointOf(result, 'deal.decision');
        expect(decision).toMatchObject({
            status: 'missed',
            quote: null,
            startSec: null,
            endSec: null,
            excludedBy: 'deal.err.feedback',
        });
        expect(decision).not.toHaveProperty('gated');
    });

    it('сработали обе ошибки — код первой по порядку конфига; сработала только вторая — её код', () => {
        const both = evaluateStability([
            decisionDone,
            feedbackDone,
            answer('deal.err.other', 'done'),
        ]);
        expect(pointOf(both, 'deal.decision')?.excludedBy).toBe(
            'deal.err.feedback',
        );
        const second = evaluateStability([
            decisionDone,
            answer('deal.err.feedback', 'missed'),
            answer('deal.err.other', 'done'),
        ]);
        expect(pointOf(second, 'deal.decision')?.excludedBy).toBe(
            'deal.err.other',
        );
    });

    it('ошибка спорная — пункт без изменений', () => {
        const result = evaluateStability([decisionDone, feedbackDone], {
            disputes: { 'deal.err.feedback': ['quote_not_found'] },
        });
        expect(pointOf(result, 'deal.decision')).toMatchObject({
            status: 'done',
            quote: 'Позвоню в четверг, чтобы узнать решение',
        });
        expect(pointOf(result, 'deal.decision')).not.toHaveProperty(
            'excludedBy',
        );
    });

    it('ошибка неустойчива — пункт без изменений', () => {
        const result = evaluateStability([
            decisionDone,
            unstableAnswer('deal.err.feedback', 'done', {
                done: 1,
                missed: 1,
            }),
        ]);
        expect(pointOf(result, 'deal.decision')?.status).toBe('done');
        expect(pointOf(result, 'deal.decision')).not.toHaveProperty(
            'excludedBy',
        );
    });

    it('ошибка «допущена» без цитаты — «не применимо», никого не исключает', () => {
        const result = evaluateStability([
            decisionDone,
            answer('deal.err.feedback', 'done', { quote: null }),
        ]);
        expect(pointOf(result, 'deal.decision')?.status).toBe('done');
    });

    it('пункт спорный + ошибка известна — «пропущен», признаки спора сняты', () => {
        const result = evaluateStability([decisionDone, feedbackDone], {
            disputes: { 'deal.decision': ['quote_not_proving'] },
        });
        const decision = pointOf(result, 'deal.decision');
        expect(decision).toMatchObject({
            status: 'missed',
            excludedBy: 'deal.err.feedback',
        });
        expect(decision).not.toHaveProperty('disputed');
        expect(decision).not.toHaveProperty('disputeReasons');
        expect(result.methodology).not.toHaveProperty('checkpointsDisputed');
    });

    it('пункт неустойчив со статусом «выполнен» + ошибка известна — «пропущен», неустойчивость снята, голоса остались', () => {
        const result = evaluateStability([
            unstableAnswer('deal.decision', 'done', { done: 1, missed: 1 }),
            feedbackDone,
        ]);
        const decision = pointOf(result, 'deal.decision');
        expect(decision).toMatchObject({
            status: 'missed',
            excludedBy: 'deal.err.feedback',
            votes: { done: 1, missed: 1 },
        });
        expect(decision).not.toHaveProperty('unstable');
        expect(result.methodology).not.toHaveProperty('checkpointsUnstable');
    });

    it('пункт «пропущен» или «не применимо» — без изменений', () => {
        for (const status of ['missed', 'not_applicable'] as const) {
            const result = evaluateStability([
                answer('deal.decision', status),
                feedbackDone,
            ]);
            expect(pointOf(result, 'deal.decision')?.status).toBe(status);
            expect(pointOf(result, 'deal.decision')).not.toHaveProperty(
                'excludedBy',
            );
        }
    });

    it('пункт-правило от исключённого пункта видит «пропущен»; исключённый в счёте как «пропущен»', () => {
        const kept = evaluateStability([decisionDone]);
        expect(pointOf(kept, 'rule.decision')?.status).toBe('done');

        const excluded = evaluateStability([decisionDone, feedbackDone]);
        expect(pointOf(excluded, 'rule.decision')?.status).toBe('missed');
        expect(excluded.methodology?.checkpointsDone).toBe(
            (kept.methodology?.checkpointsDone ?? 0) - 2,
        );
    });

    it('исключённый пункт уходит из quotesUnchecked: его цитата больше ничего не решает', () => {
        const result = evaluateStability([decisionDone, feedbackDone], {
            quotesUnchecked: ['deal.decision', 'deal.err.feedback'],
        });
        expect(result.methodology?.quotesUnchecked).toEqual([
            'deal.err.feedback',
        ]);
    });
});
