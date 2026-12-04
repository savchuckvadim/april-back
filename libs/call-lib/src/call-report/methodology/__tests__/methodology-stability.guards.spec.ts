import {
    answer,
    evaluateStability,
    point,
    pointOf,
    unstableAnswer,
    withPoints,
} from './methodology-stability.fixture';

const kplus = answer('deal.kplus', 'done');

/**
 * Что сильнее условий устойчивости (правки ревью 04.12.2026): за сбой
 * модели «обязателен» не штрафует, страховка обрыва связи сильнее
 * взаимоисключения.
 */
describe('методика: «обязателен» не штрафует за сбой модели', () => {
    it('модель пункт не вернула — остаётся «не применимо», без gated', () => {
        const result = evaluateStability([kplus]);
        const priceVs = pointOf(result, 'deal.price_vs');
        expect(priceVs?.status).toBe('not_applicable');
        expect(priceVs).not.toHaveProperty('gated');
        expect(priceVs).not.toHaveProperty('unchecked');
    });

    it('вернула «не применимо» — вывод действует, как раньше', () => {
        const result = evaluateStability([
            kplus,
            answer('deal.price_vs', 'not_applicable'),
        ]);
        expect(pointOf(result, 'deal.price_vs')).toMatchObject({
            status: 'missed',
            gated: true,
        });
    });

    it('«неприменим» к невозвращённому пункту ничего не меняет', () => {
        const result = evaluateStability([answer('cold.agreed', 'missed')]);
        expect(pointOf(result, 'cold.system')?.status).toBe('not_applicable');
        expect(pointOf(result, 'cold.system')).not.toHaveProperty('gated');
    });

    it('неустойчивый пункт модель вернула — вывод действует', () => {
        const result = evaluateStability([
            kplus,
            unstableAnswer('deal.price_vs', 'not_applicable', {
                missed: 1,
                not_applicable: 1,
            }),
        ]);
        expect(pointOf(result, 'deal.price_vs')).toMatchObject({
            status: 'missed',
            gated: true,
        });
    });
});

describe('методика: обрыв связи сильнее взаимоисключения', () => {
    const methodology = withPoints(
        point('deal.close_summary', {
            ending: true,
            excludedBy: ['deal.err.feedback'],
        }),
    );
    const pass = [
        answer('deal.close_summary', 'done'),
        answer('deal.err.feedback', 'done'),
    ];

    it('пункт о конце разговора при обрыве — «не применимо», не «пропущен», без пометки взаимоисключения', () => {
        const result = evaluateStability(pass, {
            methodology,
            connectionLost: true,
            quotesUnchecked: ['deal.close_summary'],
        });
        const summary = pointOf(result, 'deal.close_summary');
        expect(summary).toMatchObject({
            status: 'not_applicable',
            quote: null,
        });
        expect(summary).not.toHaveProperty('excludedBy');
        expect(result.methodology).not.toHaveProperty('quotesUnchecked');
    });

    it('без обрыва — «пропущен» с кодом ошибки, как раньше', () => {
        const result = evaluateStability(pass, { methodology });
        expect(pointOf(result, 'deal.close_summary')).toMatchObject({
            status: 'missed',
            excludedBy: 'deal.err.feedback',
        });
    });
});
