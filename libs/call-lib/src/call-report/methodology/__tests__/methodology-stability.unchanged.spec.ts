import type { Methodology } from '../methodology.types';
import {
    answer,
    evaluateStability,
    point,
} from './methodology-stability.fixture';

/**
 * Методика без полей устойчивости (04.12.2026) считается байт-в-байт как
 * раньше: тот же набор и порядок ключей итога и пунктов. Ожидание записано
 * в порядке ключей прежнего расчёта (до взаимоисключения и применимости).
 */
const PLAIN: Methodology = {
    code: 'plain',
    title: 'Без новых полей',
    version: '1.0.0',
    types: ['presentation'],
    principles: [],
    checkpoints: [
        point('a', { title: 'A' }),
        point('b', { title: 'B', kind: 'error' }),
        point('c', { title: 'C', subject: 'client' }),
        point('d', { title: 'D' }),
        point('r', {
            title: 'R',
            evidence: 'fact',
            rule: [{ op: 'checkpoint_done', checkpoint: 'd' }],
        }),
    ],
    caps: [],
    spirals: { enabled: false, minFull: 0, types: [] },
};

describe('методика без полей устойчивости — итог прежний до байта', () => {
    it('ключи и их порядок у итога и пунктов — как в прежнем расчёте', () => {
        const result = evaluateStability(
            [
                answer('a', 'done', { quote: 'qa' }),
                answer('b', 'done', { quote: 'qb' }),
                answer('c', 'missed'),
                answer('d', 'done', { quote: 'qd' }),
            ],
            {
                methodology: PLAIN,
                disputes: { d: ['quote_not_found'] },
                quotesUnchecked: ['a'],
            },
        );
        const expected = {
            code: 'plain',
            version: '1.0.0',
            title: 'Без новых полей',
            checkpoints: [
                {
                    code: 'a',
                    title: 'A',
                    status: 'done',
                    mandatory: true,
                    source: 'model',
                    quote: 'qa',
                    startSec: null,
                    endSec: null,
                },
                {
                    code: 'b',
                    title: 'B',
                    status: 'done',
                    mandatory: true,
                    source: 'model',
                    quote: 'qb',
                    startSec: null,
                    endSec: null,
                    kind: 'error',
                },
                {
                    code: 'c',
                    title: 'C',
                    status: 'missed',
                    mandatory: true,
                    source: 'model',
                    quote: null,
                    startSec: null,
                    endSec: null,
                    subject: 'client',
                },
                {
                    code: 'd',
                    title: 'D',
                    status: 'done',
                    mandatory: true,
                    source: 'model',
                    quote: 'qd',
                    startSec: null,
                    endSec: null,
                    disputed: true,
                    disputeReasons: ['quote_not_found'],
                },
                {
                    code: 'r',
                    title: 'R',
                    status: 'not_applicable',
                    mandatory: true,
                    source: 'rule',
                    quote: null,
                    startSec: null,
                    endSec: null,
                    dependsOnDisputed: true,
                },
            ],
            checkpointsDone: 1,
            checkpointsTotal: 2,
            errorsFound: 1,
            errorsChecked: 1,
            checkpointsDisputed: 1,
            quotesUnchecked: ['a'],
            spirals: null,
            spiralsFull: null,
            spiralsMinFull: null,
        };
        expect(JSON.stringify(result.methodology)).toBe(
            JSON.stringify(expected),
        );
    });
});
