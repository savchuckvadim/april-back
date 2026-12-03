import {
    evaluateMethodologyGoal,
    goalLevelCriteria,
    goalOfType,
} from '../methodology-goal';
import {
    CHECKPOINTS,
    GOAL,
    METHODOLOGY,
    goalOf,
    result,
    results,
    without,
} from './methodology-goal.fixture';

describe('evaluateMethodologyGoal: уровни и достигнутая цель', () => {
    it('всё выполнено — достигнут старший уровень, прокола нет', () => {
        const goal = goalOf(results());
        expect(goal).toEqual({
            title: 'Цель презентации',
            achieved: 'max',
            levels: [
                {
                    code: 'max',
                    title: 'Цель-максимум',
                    text: 'Клиент готов к счёту',
                    achieved: true,
                    criteria: [
                        { checkpoint: 'pres.client_ready', met: true },
                        { checkpoint: 'pres.decision_maker', met: true },
                        { checkpoint: 'pres.demo_agreed', met: true },
                    ],
                    met: 3,
                    total: 3,
                },
                {
                    code: 'min',
                    title: 'Цель-минимум',
                    achieved: true,
                    criteria: [{ checkpoint: 'pres.demo_agreed', met: true }],
                    met: 1,
                    total: 1,
                },
            ],
            mainFailure: null,
        });
        expect('text' in (goal?.levels[1] ?? {})).toBe(false);
    });

    it('уровень считается по критериям, а не по статусу пункта уровня', () => {
        const goal = goalOf(
            results({
                'pres.client_ready': 'missed',
                // Пункт уровня «выполнен» — но его критерий провален.
                'pres.goal_max': result('pres.goal_max', 'done', {
                    source: 'rule',
                }),
            }),
        );
        expect(goal?.levels.map(level => level.achieved)).toEqual([
            false,
            true,
        ]);
        expect(goal?.achieved).toBe('min');
        expect(goal?.levels[0]).toMatchObject({ met: 2, total: 3 });
    });

    it('«пропущен» при известном вердикте — не выполнен; «не применимо» и нет итога — не определить', () => {
        const goal = goalOf(
            without(
                results({
                    'pres.decision_maker': 'not_applicable',
                    'pres.demo_agreed': 'missed',
                }),
                'pres.client_ready',
            ),
        );
        expect(goal?.levels[0].criteria).toEqual([
            { checkpoint: 'pres.client_ready', met: null },
            { checkpoint: 'pres.decision_maker', met: null },
            { checkpoint: 'pres.demo_agreed', met: false },
        ]);
    });

    it('критерий «не применимо» (обрыв связи, неизвестные факты) — уровень не определить, прокола нет', () => {
        const goal = goalOf(results({ 'pres.demo_agreed': 'not_applicable' }));
        expect(goal?.levels.map(level => level.achieved)).toEqual([
            null,
            null,
        ]);
        expect(goal?.achieved).toBeNull();
        expect(goal?.mainFailure).toBeNull();
    });

    it('критерия нет в итогах (модель не вернула пункт) — не определить, прокола нет', () => {
        const goal = goalOf(without(results(), 'pres.demo_agreed'));
        expect(goal?.levels[1]).toMatchObject({
            achieved: null,
            criteria: [{ checkpoint: 'pres.demo_agreed', met: null }],
            met: 0,
            total: 1,
        });
        expect(goal?.mainFailure).toBeNull();
    });

    it('неизвестный вердикт (спорно, не проверен, зависит от спорного) — критерий null, уровень null', () => {
        const disputed = goalOf(
            results({
                'pres.demo_agreed': result('pres.demo_agreed', 'done', {
                    disputed: true,
                    disputeReasons: ['quote_not_found'],
                }),
            }),
        );
        expect(disputed?.levels.map(level => level.achieved)).toEqual([
            null,
            null,
        ]);
        expect(disputed?.achieved).toBeNull();
        expect(disputed?.mainFailure).toBeNull();

        const unchecked = goalOf(
            results({
                'pres.client_ready': result(
                    'pres.client_ready',
                    'not_applicable',
                    { unchecked: true },
                ),
            }),
        );
        expect(unchecked?.levels[0].criteria[0].met).toBeNull();
        expect(unchecked?.levels[0].achieved).toBeNull();
        expect(unchecked?.achieved).toBe('min');

        const dependent = goalOf(
            results({
                'pres.decision_maker': result(
                    'pres.decision_maker',
                    'not_applicable',
                    { dependsOnDisputed: true },
                ),
            }),
        );
        expect(dependent?.levels[0].criteria[1].met).toBeNull();
    });

    it('у типа звонка цели нет — null', () => {
        expect(
            evaluateMethodologyGoal(METHODOLOGY, 'cold', results()),
        ).toBeNull();
        expect(
            evaluateMethodologyGoal(METHODOLOGY, null, results()),
        ).toBeNull();
        expect(
            evaluateMethodologyGoal(
                { checkpoints: CHECKPOINTS },
                'presentation',
                results(),
            ),
        ).toBeNull();
    });
});

describe('goalOfType и goalLevelCriteria', () => {
    it('цель находится по типу звонка', () => {
        expect(goalOfType(METHODOLOGY, 'presentation')).toBe(GOAL);
        expect(goalOfType(METHODOLOGY, 'refine')).toBeNull();
    });

    it('критерии правила — пункты условий checkpoint_done по порядку, без повторов; модельный пункт — сам', () => {
        expect(
            goalLevelCriteria({
                code: 'x',
                rule: [
                    { op: 'checkpoint_done', checkpoint: 'b' },
                    { op: 'checkpoint_done', checkpoint: 'a' },
                    { op: 'checkpoint_done', checkpoint: 'b' },
                ],
            }),
        ).toEqual(['b', 'a']);
        expect(goalLevelCriteria({ code: 'x' })).toEqual(['x']);
    });
});
