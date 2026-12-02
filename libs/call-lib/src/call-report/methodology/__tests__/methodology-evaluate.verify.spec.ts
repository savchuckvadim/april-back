import { CORE_CAPS } from '../core-caps.const';
import {
    checkpointCounters,
    evaluateMethodology,
} from '../methodology-evaluate';
import type {
    CheckpointResult,
    MethodologyAnalysisView,
    MethodologyEvaluationInput,
    MethodologyPassRaw,
} from '../methodology-result.types';
import { checkpointToneOf } from '../methodology-tone';
import type { Methodology, MethodologyCheckpoint } from '../methodology.types';
import { POLYANSKY_METHODOLOGY } from '../polyansky.methodology';

const checkpoint = (
    code: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title: code,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

/**
 * Методика с проверкой вердиктов: две проверки (на одной — ограничитель
 * «пропущен»), ошибка с ограничителем «допущена», пункт по правилу от
 * статуса проверки.
 */
const METHODOLOGY: Methodology = {
    code: 'verify',
    title: 'Проверка вердиктов',
    version: '1.0.0',
    types: ['presentation'],
    principles: [],
    checkpoints: [
        checkpoint('pres.needs'),
        checkpoint('pres.budget'),
        checkpoint('pres.demo_swap', { kind: 'error' }),
        checkpoint('pres.needs_rule', {
            evidence: 'fact',
            rule: [{ op: 'checkpoint_done', checkpoint: 'pres.needs' }],
        }),
    ],
    caps: [
        {
            code: 'cap.no_needs',
            title: 'потребность не выяснена',
            when: [{ op: 'checkpoint_missed', checkpoint: 'pres.needs' }],
            target: 'PRESENTATION',
            max: 5,
        },
        {
            code: 'cap.demo_swap',
            title: 'подменил показ демо-доступом',
            when: [{ op: 'checkpoint_done', checkpoint: 'pres.demo_swap' }],
            target: 'total',
            max: 4,
        },
    ],
    spirals: { enabled: false, minFull: 0, types: [] },
    verify: { quotes: true },
};

const VIEW: MethodologyAnalysisView = {
    callType: 'presentation',
    sections: [{ section: 'PRESENTATION', relevance: 100, score: 9 }],
    score: 8,
};

const raw = (
    code: string,
    status: 'done' | 'missed',
): MethodologyPassRaw['checkpoints'][number] => ({
    code,
    status,
    quote: `цитата ${code}`,
    startSec: null,
    endSec: null,
});

const PASS: MethodologyPassRaw = {
    checkpoints: [
        raw('pres.needs', 'done'),
        raw('pres.budget', 'done'),
        raw('pres.demo_swap', 'done'),
    ],
    spirals: null,
};

const evaluate = (
    over: Partial<MethodologyEvaluationInput> = {},
): ReturnType<typeof evaluateMethodology> =>
    evaluateMethodology({
        view: VIEW,
        methodology: METHODOLOGY,
        pass: PASS,
        coreCaps: CORE_CAPS,
        norms: {},
        ...over,
    });

const byCode = (result: ReturnType<typeof evaluate>) =>
    new Map(
        (result.methodology?.checkpoints ?? []).map(item => [item.code, item]),
    );

/**
 * Спорный вердикт в итоге методики (правка ревью 02.12.2026): статус
 * хранится сырым, но пункт — «не знаем»: не засчитывается и не штрафует —
 * ни в счётчиках выполнения, ни в условиях и ограничителях; одинаково у
 * проверок и у ошибок.
 */
describe('методика: спорные пункты в итоге', () => {
    it('без спорных — всё выполнено, ограничитель ошибки срабатывает, «пропущен» — нет', () => {
        const result = evaluate();
        expect(result.methodology).toMatchObject({
            checkpointsDone: 3,
            checkpointsTotal: 3,
            errorsFound: 1,
            errorsChecked: 1,
        });
        expect(result.capsTriggered.map(cap => cap.code)).toEqual([
            'cap.demo_swap',
        ]);
        expect(result.score).toBe(4);
    });

    it('спорная проверка: статус done хранится, в счёт не входит, ограничитель «пропущен» не срабатывает, правило от неё — «не применимо»', () => {
        const result = evaluate({
            verification: { disputes: { 'pres.needs': ['wrong_speaker'] } },
        });
        const items = byCode(result);
        expect(items.get('pres.needs')).toMatchObject({
            status: 'done',
            disputed: true,
            disputeReasons: ['wrong_speaker'],
        });
        expect(items.get('pres.needs_rule')?.status).toBe('not_applicable');
        expect(items.get('pres.needs_rule')).not.toHaveProperty('unchecked');
        // Не «не относится», а «не оценено из-за спорного пункта» (W4).
        expect(items.get('pres.needs_rule')?.dependsOnDisputed).toBe(true);
        // В счёте только budget: needs спорный, needs_rule «не применимо».
        expect(result.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
            checkpointsDisputed: 1,
        });
        expect(result.capsTriggered.map(cap => cap.code)).not.toContain(
            'cap.no_needs',
        );
        expect(
            result.sections.find(item => item.section === 'PRESENTATION')
                ?.score,
        ).toBe(9);
    });

    it('спорная ошибка: ни в «допущено», ни в «проверено»; ограничитель «ошибка допущена» не срабатывает', () => {
        const result = evaluate({
            verification: {
                disputes: {
                    'pres.demo_swap': ['quote_not_proving', 'quote_not_found'],
                },
            },
        });
        expect(byCode(result).get('pres.demo_swap')?.disputeReasons).toEqual([
            'quote_not_found',
            'quote_not_proving',
        ]);
        expect(result.methodology).toMatchObject({
            errorsFound: 0,
            errorsChecked: 0,
            checkpointsDisputed: 1,
        });
        expect(result.capsTriggered.map(cap => cap.code)).not.toContain(
            'cap.demo_swap',
        );
        expect(result.score).toBe(8);
    });

    it('спор у невыполненного пункта и у неизвестного кода не ставится; непроверенные цитаты — в итог', () => {
        const result = evaluate({
            pass: {
                ...PASS,
                checkpoints: [
                    raw('pres.needs', 'missed'),
                    ...PASS.checkpoints.slice(1),
                ],
            },
            verification: {
                disputes: {
                    'pres.needs': ['quote_not_found'],
                    'pres.ghost': ['quote_not_found'],
                },
                quotesUnchecked: ['pres.budget'],
            },
        });
        expect(byCode(result).get('pres.needs')).not.toHaveProperty('disputed');
        expect(result.methodology?.checkpointsDisputed).toBeUndefined();
        expect(result.methodology?.quotesUnchecked).toEqual(['pres.budget']);
    });

    it('без проверки и с пустой проверкой — итог тот же до байта, новых ключей нет', () => {
        const plain = evaluate();
        const empty = evaluate({ verification: { disputes: {} } });
        expect(JSON.stringify(empty)).toBe(JSON.stringify(plain));
        expect(Object.keys(plain.methodology ?? {})).not.toEqual(
            expect.arrayContaining(['checkpointsDisputed']),
        );

        const polyansky = (verification?: {
            disputes: Record<string, never>;
        }) =>
            evaluateMethodology({
                view: VIEW,
                methodology: POLYANSKY_METHODOLOGY,
                pass: null,
                coreCaps: CORE_CAPS,
                norms: {},
                ...(verification ? { verification } : {}),
            });
        expect(JSON.stringify(polyansky({ disputes: {} }))).toBe(
            JSON.stringify(polyansky()),
        );
    });

    it('счётчики по готовым итогам: спорный — только в числе спорных; тон спорного — нейтральный', () => {
        const item = (
            code: string,
            over: Partial<CheckpointResult> = {},
        ): CheckpointResult => ({
            code,
            title: code,
            status: 'done',
            mandatory: true,
            source: 'model',
            quote: 'цитата',
            startSec: null,
            endSec: null,
            ...over,
        });
        expect(
            checkpointCounters([
                item('a'),
                item('b', {
                    disputed: true,
                    disputeReasons: ['wrong_speaker'],
                }),
                item('e', { kind: 'error', disputed: true }),
            ]),
        ).toEqual({
            checkpointsDone: 1,
            checkpointsTotal: 1,
            checkpointsDisputed: 2,
            errorsFound: 0,
            errorsChecked: 0,
        });
        expect(checkpointToneOf('done', 'check', true)).toBe('neutral');
        expect(checkpointToneOf('done', 'error', true)).toBe('neutral');
    });
});
