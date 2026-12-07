import { buildMethodologyFacts } from '../methodology-evaluate';
import { withFactsConfirmation } from '../methodology-facts-conflict';
import { modelCheckpointResults } from '../methodology-model-results';
import type { CheckpointResult } from '../methodology-result.types';
import type { CheckpointDisputeReason } from '../methodology-verify.types';
import {
    CLIENT_AGREED,
    DEMO_CONFIRM,
    DEMO_SET,
    INTRO,
    NOT_PROVING,
    STEP_DEMO,
    coldMethodology,
    coldPass,
    evaluateCold,
    pointOf,
} from './methodology-facts-confirm.fixture';

/**
 * Факты разбора снимают спор «цитата не доказывает пункт» (07.12.2026,
 * garantservisvoronezh): «А может я вас в среду наберу…» — «Ну, давайте» —
 * «в первой половине дня». Пункт «выполнен», цитата одна пункт не
 * доказывает, а в том же разборе записан показ со временем — пункт
 * обычный «выполнен». Цитата не найдена или слова не той стороны — спор
 * остаётся.
 */

describe('«выполнен» + quote_not_proving + confirm выполнен', () => {
    const evaluation = evaluateCold();
    const methodology = evaluation.methodology;

    it.each([DEMO_SET, CLIENT_AGREED])(
        'пункт %s не спорный: нет disputed и disputeReasons',
        code => {
            const point = pointOf(evaluation, code);
            expect(point?.status).toBe('done');
            expect(point).not.toHaveProperty('disputed');
            expect(point).not.toHaveProperty('disputeReasons');
        },
    );

    it('засчитывается: выполнено 3 из 3, спорных нет', () => {
        expect(methodology?.checkpointsDone).toBe(3);
        expect(methodology?.checkpointsTotal).toBe(3);
        expect(methodology).not.toHaveProperty('checkpointsDisputed');
    });

    it('критерии цели выполнены, уровни достигнуты, прокола нет', () => {
        const goal = methodology?.goal;
        expect(
            goal?.levels.flatMap(level =>
                level.criteria.map(criterion => criterion.met),
            ),
        ).toEqual([true, true]);
        expect(goal?.levels.map(level => level.achieved)).toEqual([true, true]);
        expect(goal?.achieved).toBe('max');
        expect(goal?.mainFailure).toBeNull();
    });

    it('итог как без спора вовсе (байт в байт)', () => {
        expect(JSON.stringify(evaluation)).toBe(
            JSON.stringify(evaluateCold({ disputes: {} })),
        );
    });

    it('итог проверки: пункт не попадает в «не проверено»', () => {
        const withUnchecked = evaluateCold({ quotesUnchecked: [INTRO] });
        expect(withUnchecked.methodology?.quotesUnchecked).toEqual([INTRO]);
        expect(pointOf(withUnchecked, DEMO_SET)).not.toHaveProperty('disputed');
    });
});

describe('причины, которые факты не снимают', () => {
    it.each<[string, CheckpointDisputeReason[]]>([
        ['цитата не найдена', ['quote_not_found']],
        ['слова не той стороны', ['wrong_speaker']],
        [
            'не найдена и не доказывает',
            ['quote_not_found', 'quote_not_proving'],
        ],
        [
            'не та сторона и не доказывает',
            ['wrong_speaker', 'quote_not_proving'],
        ],
        ['все три', ['quote_not_found', 'wrong_speaker', 'quote_not_proving']],
    ])('%s — спорный, причины целы', (_name, reasons) => {
        const evaluation = evaluateCold({
            disputes: { [DEMO_SET]: reasons },
        });
        expect(pointOf(evaluation, DEMO_SET)).toMatchObject({
            status: 'done',
            disputed: true,
            disputeReasons: reasons,
        });
        expect(evaluation.methodology?.checkpointsDisputed).toBe(1);
        expect(evaluation.methodology?.goal?.levels[0].criteria[0].met).toBe(
            null,
        );
    });
});

describe('когда ничего не меняется', () => {
    const disputedDemo = (evaluation: ReturnType<typeof evaluateCold>) =>
        expect(pointOf(evaluation, DEMO_SET)).toMatchObject({
            status: 'done',
            disputed: true,
            disputeReasons: ['quote_not_proving'],
        });

    it('неизвестный факт (шага в разборе нет) — спорный как был', () => {
        disputedDemo(evaluateCold({ nextStep: undefined }));
    });

    it('условие confirm не выполнено (шаг без даты и времени) — спорный', () => {
        disputedDemo(
            evaluateCold({
                nextStep: { ...STEP_DEMO, date: null, time: null },
            }),
        );
    });

    it('без поля facts — спорный как был', () => {
        const evaluation = evaluateCold({ methodology: coldMethodology({}) });
        disputedDemo(evaluation);
        expect(pointOf(evaluation, CLIENT_AGREED)?.disputed).toBe(true);
        expect(evaluation.methodology?.checkpointsDisputed).toBe(2);
    });

    it('confirm только у одного пункта — снят только его спор', () => {
        const evaluation = evaluateCold({
            methodology: coldMethodology({ [DEMO_SET]: DEMO_CONFIRM }),
        });
        expect(pointOf(evaluation, DEMO_SET)).not.toHaveProperty('disputed');
        expect(pointOf(evaluation, CLIENT_AGREED)?.disputed).toBe(true);
    });

    it('«пропущен» + confirm — по-прежнему facts_conflict', () => {
        const evaluation = evaluateCold({
            pass: coldPass({ [DEMO_SET]: 'missed' }),
        });
        expect(pointOf(evaluation, DEMO_SET)).toMatchObject({
            status: 'missed',
            disputed: true,
            disputeReasons: ['facts_conflict'],
        });
    });

    it('«не применимо» с confirm — не трогается', () => {
        const evaluation = evaluateCold({
            pass: coldPass({ [DEMO_SET]: 'not_applicable' }),
        });
        expect(pointOf(evaluation, DEMO_SET)?.status).toBe('not_applicable');
        expect(pointOf(evaluation, DEMO_SET)).not.toHaveProperty('disputed');
    });

    it('deny при «выполнен» после снятия — facts_conflict', () => {
        const evaluation = evaluateCold({
            methodology: coldMethodology({
                [DEMO_SET]: {
                    ...DEMO_CONFIRM,
                    deny: [{ op: 'is', field: 'nextStepSet', value: true }],
                },
            }),
        });
        expect(pointOf(evaluation, DEMO_SET)).toMatchObject({
            disputed: true,
            disputeReasons: ['facts_conflict'],
        });
    });
});

describe('проверка вердиктов и повторный расчёт', () => {
    it('пункты для проверки цитат (без facts) спор не снимают', () => {
        const results = modelCheckpointResults(
            coldMethodology(),
            'cold',
            coldPass(),
            false,
            NOT_PROVING,
        );
        expect(results.find(result => result.code === DEMO_SET)).toMatchObject({
            disputed: true,
            disputeReasons: ['quote_not_proving'],
        });
    });

    it('пункты для проверки цитат (без споров) — все «выполнен», не спорные', () => {
        const results = modelCheckpointResults(
            coldMethodology(),
            'cold',
            coldPass(),
            false,
        );
        expect(results.map(result => result.status)).toEqual([
            'done',
            'done',
            'done',
        ]);
        expect(results.some(result => result.disputed === true)).toBe(false);
    });

    it('разбор → переразбор по тем же данным — тот же итог', () => {
        const first = evaluateCold();
        const second = evaluateCold();
        expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    });

    it('withFactsConfirmation не мутирует исходный пункт', () => {
        const disputed: CheckpointResult = {
            code: DEMO_SET,
            title: DEMO_SET,
            status: 'done',
            mandatory: true,
            source: 'model',
            quote: 'цитата',
            startSec: null,
            endSec: null,
            disputed: true,
            disputeReasons: ['quote_not_proving'],
        };
        const confirmed = withFactsConfirmation(
            disputed,
            { facts: DEMO_CONFIRM },
            buildMethodologyFacts(
                { callType: 'cold', sections: [], nextStep: STEP_DEMO },
                null,
            ),
        );
        expect(confirmed).not.toHaveProperty('disputed');
        expect(disputed.disputed).toBe(true);
        expect(disputed.disputeReasons).toEqual(['quote_not_proving']);
    });

    it('без фактов (undefined) — тот же объект', () => {
        const result: CheckpointResult = {
            code: DEMO_SET,
            title: DEMO_SET,
            status: 'done',
            mandatory: true,
            source: 'model',
            quote: null,
            startSec: null,
            endSec: null,
            disputed: true,
            disputeReasons: ['quote_not_proving'],
        };
        expect(
            withFactsConfirmation(result, { facts: DEMO_CONFIRM }, undefined),
        ).toBe(result);
    });
});
