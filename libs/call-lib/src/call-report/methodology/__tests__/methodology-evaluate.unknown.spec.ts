import { CORE_CAPS } from '../core-caps.const';
import { evaluateMethodology } from '../methodology-evaluate';
import type { MethodologyPassRaw } from '../methodology-result.types';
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

/**
 * Пункт группы demo, правило «показ не сделан» от него и ограничитель на
 * пропуск правила; ещё одна проверка в своей группе.
 */
const METHODOLOGY: Methodology = {
    code: 'unknown',
    title: 'Неизвестный вердикт',
    version: '1.0.0',
    types: ['presentation'],
    principles: [],
    passMode: 'groups',
    checkpoints: [
        checkpoint('pres.demo', { group: 'demo' }),
        checkpoint('pres.needs', { group: 'needs' }),
        checkpoint('pres.demo_rule', {
            evidence: 'fact',
            rule: [{ op: 'checkpoint_done', checkpoint: 'pres.demo' }],
        }),
    ],
    caps: [
        {
            code: 'cap.no_demo',
            title: 'показа не было',
            when: [{ op: 'checkpoint_missed', checkpoint: 'pres.demo_rule' }],
            target: 'total',
            max: 4,
        },
    ],
    spirals: { enabled: false, minFull: 0, types: [] },
};

const evaluate = (pass: MethodologyPassRaw) =>
    evaluateMethodology({
        view: {
            callType: 'presentation',
            sections: [],
            score: 8,
        },
        methodology: METHODOLOGY,
        pass,
        coreCaps: CORE_CAPS,
        norms: {},
    });

const needsDone: MethodologyPassRaw['checkpoints'][number] = {
    code: 'pres.needs',
    status: 'done',
    quote: 'цитата',
    startSec: null,
    endSec: null,
};

/**
 * Неизвестный вердикт от сбоя запроса группы (правка ревью 02.12.2026):
 * правило, зависящее от непроверенного пункта, — «не применимо» и само «не
 * проверено», в счёт не входит, ограничитель по нему не срабатывает.
 * Настоящее «не применимо» от модели — как раньше.
 */
describe('методика: правило от пункта с неизвестным вердиктом', () => {
    it('группа не проверена — правило «не применимо» и «не проверено», не в счёте, ограничитель молчит', () => {
        const result = evaluate({
            checkpoints: [needsDone],
            spirals: null,
            groupsUnchecked: ['demo'],
        });
        const rule = result.methodology?.checkpoints.find(
            item => item.code === 'pres.demo_rule',
        );
        expect(rule).toMatchObject({
            status: 'not_applicable',
            unchecked: true,
        });
        expect(result.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
        });
        expect(result.capsTriggered).toEqual([]);
        expect(result.score).toBe(8);
    });

    it('модель сама ответила «не применимо» — правило считается как раньше: пропущено, ограничитель срабатывает', () => {
        const result = evaluate({
            checkpoints: [
                needsDone,
                {
                    code: 'pres.demo',
                    status: 'not_applicable',
                    quote: null,
                    startSec: null,
                    endSec: null,
                },
            ],
            spirals: null,
        });
        const rule = result.methodology?.checkpoints.find(
            item => item.code === 'pres.demo_rule',
        );
        expect(rule?.status).toBe('missed');
        expect(rule).not.toHaveProperty('unchecked');
        expect(result.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 2,
        });
        expect(result.capsTriggered.map(cap => cap.code)).toEqual([
            'cap.no_demo',
        ]);
        expect(result.score).toBe(4);
    });
});
