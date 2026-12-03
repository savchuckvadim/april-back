import { CORE_CAPS } from '../core-caps.const';
import { evaluateMethodology } from '../methodology-evaluate';
import type {
    MethodologyAnalysisView,
    MethodologyOutcome,
    MethodologyPassRaw,
} from '../methodology-result.types';
import type { Methodology, MethodologyCheckpoint } from '../methodology.types';

/**
 * Методики для тестов раскладки «от цели» в итоге: без новых полей (бейджи
 * у пунктов есть) и с группами, названиями групп и целью презентации.
 */

export const point = (
    code: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation', 'refine'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

/** Методика без новых полей и без групп; у пунктов есть бейджи. */
export const PLAIN: Methodology = {
    code: 'plain',
    title: 'Без раскладки',
    version: '1.0.0',
    types: ['presentation', 'refine'],
    principles: [],
    checkpoints: [
        point('pres.needs', { badge: 'Потребности' }),
        point('pres.demo_agreed', { badge: 'Демонстрация' }),
        point('pres.price_early', { kind: 'error' }),
    ],
    caps: [],
    spirals: { enabled: false, minFull: 0, types: [] },
};

/** Та же методика с группами, названиями групп и целью презентации. */
export const WITH_GOAL: Methodology = {
    ...PLAIN,
    code: 'with-goal',
    checkpoints: [
        point('pres.needs', { badge: 'Потребности', group: 'needs' }),
        point('pres.demo_agreed', {
            badge: 'Демонстрация',
            group: 'demo',
            types: ['presentation'],
        }),
        point('pres.price_early', { kind: 'error', group: 'demo' }),
        point('pres.goal_min', {
            evidence: 'fact',
            types: ['presentation'],
            rule: [{ op: 'checkpoint_done', checkpoint: 'pres.demo_agreed' }],
        }),
    ],
    groupTitles: { needs: 'Потребности', demo: 'Демонстрация' },
    goals: [
        {
            types: ['presentation'],
            title: 'Цель презентации',
            levels: [
                {
                    code: 'min',
                    title: 'Цель-минимум',
                    checkpoint: 'pres.goal_min',
                },
            ],
            causes: [
                {
                    criterion: 'pres.demo_agreed',
                    checkpoints: ['pres.needs', 'pres.price_early'],
                },
            ],
        },
    ],
};

export const viewOf = (callType: string): MethodologyAnalysisView => ({
    callType,
    sections: [{ section: 'PRESENTATION', relevance: 100, score: 8 }],
    score: 8,
});

export const raw = (
    code: string,
    status: 'done' | 'missed' | 'not_applicable',
): MethodologyPassRaw['checkpoints'][number] => ({
    code,
    status,
    quote: status === 'done' ? `цитата ${code}` : null,
    startSec: null,
    endSec: null,
});

export const PASS: MethodologyPassRaw = {
    checkpoints: [
        raw('pres.needs', 'missed'),
        raw('pres.demo_agreed', 'missed'),
        raw('pres.price_early', 'done'),
    ],
    spirals: null,
};

export const outcomeOf = (
    methodology: Methodology,
    callType = 'presentation',
    pass: MethodologyPassRaw = PASS,
): MethodologyOutcome => {
    const outcome = evaluateMethodology({
        view: viewOf(callType),
        methodology,
        pass,
        coreCaps: CORE_CAPS,
        norms: {},
    }).methodology;
    if (outcome === null) throw new Error('методика не применилась');
    return outcome;
};

export const LAYOUT_KEYS = ['groupTitles', 'goal'];
