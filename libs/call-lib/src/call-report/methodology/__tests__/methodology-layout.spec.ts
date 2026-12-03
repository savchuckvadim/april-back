import { CORE_CAPS } from '../core-caps.const';
import { evaluateMethodology } from '../methodology-evaluate';
import {
    methodologyHasLayout,
    withMethodologyLayout,
} from '../methodology-layout';
import type {
    MethodologyAnalysisView,
    MethodologyOutcome,
    MethodologyPassRaw,
} from '../methodology-result.types';
import type { Methodology, MethodologyCheckpoint } from '../methodology.types';
import { POLYANSKY_METHODOLOGY } from '../polyansky.methodology';

const point = (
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
const PLAIN: Methodology = {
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
const WITH_GOAL: Methodology = {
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

const viewOf = (callType: string): MethodologyAnalysisView => ({
    callType,
    sections: [{ section: 'PRESENTATION', relevance: 100, score: 8 }],
    score: 8,
});

const raw = (
    code: string,
    status: 'done' | 'missed' | 'not_applicable',
): MethodologyPassRaw['checkpoints'][number] => ({
    code,
    status,
    quote: status === 'done' ? `цитата ${code}` : null,
    startSec: null,
    endSec: null,
});

const PASS: MethodologyPassRaw = {
    checkpoints: [
        raw('pres.needs', 'missed'),
        raw('pres.demo_agreed', 'missed'),
        raw('pres.price_early', 'done'),
    ],
    spirals: null,
};

const outcomeOf = (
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

const LAYOUT_KEYS = ['groupTitles', 'goal'];

describe('итог методики: раскладка «от цели»', () => {
    it('группа и бейдж пунктов, названия групп, блок цели — посчитан после правил', () => {
        const outcome = outcomeOf(WITH_GOAL);
        expect(
            outcome.checkpoints.map(item => [
                item.code,
                item.group,
                item.badge,
            ]),
        ).toEqual([
            ['pres.needs', 'needs', 'Потребности'],
            ['pres.demo_agreed', 'demo', 'Демонстрация'],
            ['pres.price_early', 'demo', undefined],
            ['pres.goal_min', undefined, undefined],
        ]);
        expect('badge' in outcome.checkpoints[2]).toBe(false);
        expect('group' in outcome.checkpoints[3]).toBe(false);
        expect(outcome.groupTitles).toEqual({
            needs: 'Потребности',
            demo: 'Демонстрация',
        });
        expect(outcome.goal).toEqual({
            title: 'Цель презентации',
            achieved: null,
            levels: [
                {
                    code: 'min',
                    title: 'Цель-минимум',
                    achieved: false,
                    criteria: [{ checkpoint: 'pres.demo_agreed', met: false }],
                    met: 0,
                    total: 1,
                },
            ],
            mainFailure: {
                level: 'min',
                criterion: 'pres.demo_agreed',
                text: 'Не выполнено: Пункт pres.demo_agreed',
                causes: [
                    {
                        checkpoint: 'pres.needs',
                        text: 'Не сделано: Пункт pres.needs',
                    },
                    {
                        checkpoint: 'pres.price_early',
                        text: 'Пункт pres.price_early',
                    },
                ],
                circumstances: false,
            },
        });
        // Счёт и статусы — прежние: проверки needs, demo и правило goal_min.
        expect(outcome).toMatchObject({
            checkpointsDone: 0,
            checkpointsTotal: 3,
            errorsFound: 1,
        });
    });

    it('спорный пункт — критерий не определён: уровень null, прокола нет', () => {
        const outcome = evaluateMethodology({
            view: viewOf('presentation'),
            methodology: WITH_GOAL,
            pass: {
                ...PASS,
                checkpoints: [raw('pres.demo_agreed', 'done')],
            },
            coreCaps: CORE_CAPS,
            norms: {},
            verification: {
                disputes: { 'pres.demo_agreed': ['wrong_speaker'] },
            },
        }).methodology;
        expect(outcome?.goal).toMatchObject({
            achieved: null,
            levels: [{ achieved: null, criteria: [{ met: null }] }],
            mainFailure: null,
        });
    });

    it('у типа без цели — цели нет; названия — только групп, чьи пункты вошли в итог', () => {
        const outcome = outcomeOf(WITH_GOAL, 'refine');
        expect('goal' in outcome).toBe(false);
        expect(outcome.groupTitles).toEqual({
            needs: 'Потребности',
            demo: 'Демонстрация',
        });
        const onlyNeeds = outcomeOf(
            {
                ...WITH_GOAL,
                checkpoints: WITH_GOAL.checkpoints.filter(
                    item => item.code !== 'pres.price_early',
                ),
            },
            'refine',
        );
        expect(onlyNeeds.groupTitles).toEqual({ needs: 'Потребности' });
    });

    it('группы без целей и названий — группа и бейдж есть, названий и цели нет', () => {
        const groupsOnly: Methodology = {
            ...PLAIN,
            checkpoints: [
                point('pres.needs', { badge: 'Потребности', group: 'needs' }),
                point('pres.demo_agreed'),
            ],
        };
        const outcome = outcomeOf(groupsOnly);
        expect(outcome.checkpoints[0]).toMatchObject({
            group: 'needs',
            badge: 'Потребности',
        });
        expect(Object.keys(outcome)).toEqual(
            expect.not.arrayContaining(LAYOUT_KEYS),
        );
    });

    it('методика без новых полей и без групп — итог без новых ключей, хотя бейджи в конфиге есть', () => {
        const outcome = outcomeOf(PLAIN);
        expect(Object.keys(outcome)).toEqual(
            expect.not.arrayContaining(LAYOUT_KEYS),
        );
        for (const item of outcome.checkpoints) {
            expect(Object.keys(item)).toEqual(
                expect.not.arrayContaining(['group', 'badge']),
            );
        }
        expect(methodologyHasLayout(PLAIN)).toBe(false);
    });

    it('встроенный «Полянский» — без изменений: раскладки нет, итог тот же объект', () => {
        expect(methodologyHasLayout(POLYANSKY_METHODOLOGY)).toBe(false);
        const outcome = outcomeOf(POLYANSKY_METHODOLOGY, 'presentation', {
            checkpoints: POLYANSKY_METHODOLOGY.checkpoints
                .filter(item => item.rule === undefined)
                .map(item => raw(item.code, 'done')),
            spirals: null,
        });
        expect(
            withMethodologyLayout(
                POLYANSKY_METHODOLOGY,
                'presentation',
                outcome,
            ),
        ).toBe(outcome);
        expect(Object.keys(outcome)).toEqual(
            expect.not.arrayContaining(LAYOUT_KEYS),
        );
        for (const item of outcome.checkpoints) {
            expect(Object.keys(item)).toEqual(
                expect.not.arrayContaining(['group', 'badge']),
            );
        }
    });
});
