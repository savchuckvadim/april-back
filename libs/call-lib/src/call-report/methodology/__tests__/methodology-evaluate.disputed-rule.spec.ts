import { CORE_CAPS } from '../core-caps.const';
import { evaluateMethodology } from '../methodology-evaluate';
import type {
    CheckpointResult,
    MethodologyPassRaw,
} from '../methodology-result.types';
import type { MethodologyVerification } from '../methodology-verify.types';
import type { Methodology, MethodologyCheckpoint } from '../methodology.types';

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

const ruleOn = (...codes: string[]): Partial<MethodologyCheckpoint> => ({
    evidence: 'fact',
    rule: codes.map(code => ({
        op: 'checkpoint_done' as const,
        checkpoint: code,
    })),
});

/**
 * Правило от проверки needs, правило от этого правила (цепочка), правило
 * от needs и demo сразу; ограничитель на пропуск правила от needs.
 */
const METHODOLOGY: Methodology = {
    code: 'disputed-rule',
    title: 'Правило от спорного пункта',
    version: '1.0.0',
    types: ['presentation'],
    principles: [],
    passMode: 'groups',
    checkpoints: [
        checkpoint('pres.demo', { group: 'demo' }),
        checkpoint('pres.needs', { group: 'needs' }),
        checkpoint('pres.needs_rule', ruleOn('pres.needs')),
        checkpoint('pres.chain_rule', ruleOn('pres.needs_rule')),
        checkpoint('pres.both_rule', ruleOn('pres.needs', 'pres.demo')),
    ],
    caps: [
        {
            code: 'cap.no_needs_rule',
            title: 'потребность не подтверждена',
            when: [{ op: 'checkpoint_missed', checkpoint: 'pres.needs_rule' }],
            target: 'total',
            max: 4,
        },
    ],
    spirals: { enabled: false, minFull: 0, types: [] },
    verify: { quotes: true },
};

const done = (code: string): MethodologyPassRaw['checkpoints'][number] => ({
    code,
    status: 'done',
    quote: `цитата ${code}`,
    startSec: null,
    endSec: null,
});

const NEEDS_DISPUTED: MethodologyVerification = {
    disputes: { 'pres.needs': ['wrong_speaker'] },
};

const evaluate = (
    pass: MethodologyPassRaw,
    verification?: MethodologyVerification,
) =>
    evaluateMethodology({
        view: { callType: 'presentation', sections: [], score: 8 },
        methodology: METHODOLOGY,
        pass,
        coreCaps: CORE_CAPS,
        norms: {},
        ...(verification ? { verification } : {}),
    });

const byCode = (
    result: ReturnType<typeof evaluate>,
): Map<string, CheckpointResult> =>
    new Map(
        (result.methodology?.checkpoints ?? []).map(item => [item.code, item]),
    );

/**
 * Правило от спорного пункта (W4, правка ревью 02.12.2026): «не применимо»
 * с пометкой dependsOnDisputed — лента и страница звонка пишут «не оценено
 * из-за спорного пункта», а не «не относится». В счёт не входит,
 * ограничитель по нему молчит; цепочка правил наследует пометку; сбой
 * группы важнее спора.
 */
describe('методика: правило от спорного пункта', () => {
    it('правило и цепочка от спорного — «не применимо» с пометкой, не «не проверено»; в счёте только demo', () => {
        const result = evaluate(
            {
                checkpoints: [done('pres.demo'), done('pres.needs')],
                spirals: null,
            },
            NEEDS_DISPUTED,
        );
        const items = byCode(result);
        for (const code of [
            'pres.needs_rule',
            'pres.chain_rule',
            'pres.both_rule',
        ]) {
            expect(items.get(code)).toMatchObject({
                status: 'not_applicable',
                dependsOnDisputed: true,
            });
            expect(items.get(code)).not.toHaveProperty('unchecked');
            expect(items.get(code)).not.toHaveProperty('disputed');
        }
        expect(result.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
            checkpointsDisputed: 1,
        });
        expect(result.capsTriggered).toEqual([]);
        expect(result.score).toBe(8);
    });

    it('правило от спорного и от непроверенного сразу — «не проверено» (сбой важнее спора)', () => {
        const result = evaluate(
            {
                checkpoints: [done('pres.needs')],
                spirals: null,
                groupsUnchecked: ['demo'],
            },
            NEEDS_DISPUTED,
        );
        const items = byCode(result);
        expect(items.get('pres.both_rule')).toMatchObject({
            status: 'not_applicable',
            unchecked: true,
        });
        expect(items.get('pres.both_rule')).not.toHaveProperty(
            'dependsOnDisputed',
        );
        expect(items.get('pres.needs_rule')?.dependsOnDisputed).toBe(true);
        expect(result.methodology).toMatchObject({
            checkpointsDone: 0,
            checkpointsTotal: 0,
            checkpointsDisputed: 1,
        });
    });

    it('без спора правила считаются как раньше, пометки нет ни у одного пункта', () => {
        const result = evaluate({
            checkpoints: [done('pres.demo'), done('pres.needs')],
            spirals: null,
        });
        const items = [...byCode(result).values()];
        expect(items.map(item => item.status)).toEqual([
            'done',
            'done',
            'done',
            'done',
            'done',
        ]);
        expect(
            items.filter(item => item.dependsOnDisputed !== undefined),
        ).toEqual([]);
        expect(result.methodology).toMatchObject({
            checkpointsDone: 5,
            checkpointsTotal: 5,
        });
    });
});
