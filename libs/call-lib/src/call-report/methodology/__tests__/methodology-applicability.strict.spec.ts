import {
    answer,
    evaluateStability,
    point,
    pointOf,
    withPoints,
} from './methodology-stability.fixture';

/**
 * Строгие ворота и пункт-ворота (07.12.2026, «обсуждение КП без показа»
 * Воронежа): цена не названа — зависимые пункты «неприменимо» при любом
 * ответе модели; у самой «цены» не бывает «не выполнен».
 */
const GATE = 'offer.price';
const methodology = withPoints(
    point(GATE, { applicable: { neverMissed: true } }),
    point('offer.docs', {
        applicable: { onlyWhenDone: [GATE], strict: true },
    }),
    point('offer.loose', { applicable: { onlyWhenDone: [GATE] } }),
);
const run = (
    gate: 'done' | 'missed' | 'not_applicable',
    dependent: Parameters<typeof answer>[1],
    disputes?: Record<string, ['quote_not_proving']>,
) =>
    evaluateStability(
        [
            answer(GATE, gate),
            answer('offer.docs', dependent),
            answer('offer.loose', dependent),
        ],
        { methodology, ...(disputes ? { disputes } : {}) },
    );

describe('методика: строгие ворота (applicable.strict)', () => {
    it('ворота не пройдены, модель сказала «выполнен» — «неприменимо» без цитаты; без strict — как было', () => {
        const result = run('not_applicable', 'done');
        expect(pointOf(result, 'offer.docs')).toMatchObject({
            status: 'not_applicable',
            quote: null,
            gated: true,
        });
        expect(pointOf(result, 'offer.loose')).toMatchObject({
            status: 'done',
        });
    });

    it('спорный «выполнен» за непройденными воротами — «неприменимо», спор снят', () => {
        const result = run('not_applicable', 'done', {
            'offer.docs': ['quote_not_proving'],
        });
        const docs = pointOf(result, 'offer.docs');
        expect(docs).toMatchObject({ status: 'not_applicable' });
        expect(docs).not.toHaveProperty('disputed');
        expect(docs).not.toHaveProperty('disputeReasons');
    });

    it('ворота пройдены — ответ модели не меняется', () => {
        const result = run('done', 'missed');
        expect(pointOf(result, 'offer.docs')).toMatchObject({
            status: 'missed',
        });
    });
});

describe('методика: пункт-ворота (applicable.neverMissed)', () => {
    it('«не выполнен» у ворот — «неприменимо», зависимые тоже «неприменимо»', () => {
        const result = run('missed', 'missed');
        expect(pointOf(result, GATE)).toMatchObject({
            status: 'not_applicable',
            gated: true,
        });
        expect(pointOf(result, 'offer.docs')).toMatchObject({
            status: 'not_applicable',
        });
        expect(pointOf(result, 'offer.loose')).toMatchObject({
            status: 'not_applicable',
        });
    });

    it('«выполнен» у ворот остаётся', () => {
        expect(pointOf(run('done', 'done'), GATE)).toMatchObject({
            status: 'done',
        });
    });
});
