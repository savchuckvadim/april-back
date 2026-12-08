import {
    GOAL_CHECKPOINTS,
    GOAL_OUTCOME,
    goalAnalysis,
    KP_LEVEL,
    KP_POINTS,
    methodologyOf,
} from './call-page-goal.fixture';

/**
 * Цель «не оценивается» (08.12.2026, отзыв руководителя клиента: до нужного
 * человека не дозвонились — «обычный нерезультативный звонок»): у всех
 * уровней все критерии «неприменимо» — разговор до цели не дошёл. Раньше
 * страница писала «Цель не определена: не все критерии удалось оценить»,
 * что читалось как сбой разбора.
 */

describe('страница звонка: цель не оценивается', () => {
    /** Цель из одного уровня КП: до нужного человека не дозвонились. */
    const singleLevelGoal = (
        points: readonly Record<string, unknown>[] = KP_POINTS,
        level: Record<string, unknown> = KP_LEVEL,
    ) =>
        methodologyOf(
            goalAnalysis({
                checkpoints: [...GOAL_CHECKPOINTS, ...points],
                goal: { ...GOAL_OUTCOME, levels: [level], mainFailure: null },
            }),
        ).goal;

    it('все критерии «неприменимо» — «не оценивается», а не «не определена»', () => {
        const goal = singleLevelGoal();
        expect(goal).toMatchObject({
            tone: 'neutral',
            statusTitle: 'Цель не оценивается: разговор до неё не дошёл',
            mainFailure: null,
        });
        expect(goal?.levels[0]).toMatchObject({
            achieved: null,
            tone: 'neutral',
            statusTitle: 'не оценивается',
        });
    });

    it('два уровня, оба «неприменимо» — «не оценивается», показан старший', () => {
        const goal = methodologyOf(
            goalAnalysis({
                checkpoints: [...GOAL_CHECKPOINTS, ...KP_POINTS],
                goal: {
                    ...GOAL_OUTCOME,
                    levels: [KP_LEVEL, { ...KP_LEVEL, code: 'kp2' }],
                    mainFailure: null,
                },
            }),
        ).goal;
        expect(goal?.statusTitle).toBe(
            'Цель не оценивается: разговор до неё не дошёл',
        );
        expect(goal?.levels.map(level => level.code)).toEqual(['kp']);
    });

    it('неустойчивый критерий или пункт без строки — цель «не определена»', () => {
        const unstable = singleLevelGoal([
            { ...KP_POINTS[0], unstable: true },
            KP_POINTS[1],
        ]);
        expect(unstable?.statusTitle).toBe(
            'Цель не определена: не все критерии удалось оценить',
        );
        expect(unstable?.levels[0].statusTitle).toBe('не определить');
        const noRow = singleLevelGoal(KP_POINTS, {
            ...KP_LEVEL,
            criteria: [
                ...KP_LEVEL.criteria,
                { checkpoint: 'kp.unknown', met: null },
            ],
        });
        expect(noRow?.statusTitle).toBe(
            'Цель не определена: не все критерии удалось оценить',
        );
    });

    it('младший уровень «неприменимо», старший провален — «не достигнута»', () => {
        const goal = methodologyOf(
            goalAnalysis({
                checkpoints: [...GOAL_CHECKPOINTS, ...KP_POINTS],
                goal: {
                    ...GOAL_OUTCOME,
                    levels: [
                        GOAL_OUTCOME.levels[0],
                        { ...KP_LEVEL, achieved: false },
                    ],
                    mainFailure: null,
                },
            }),
        ).goal;
        expect(goal?.statusTitle).toBe('Цель не достигнута');
        expect(goal?.levels[0].statusTitle).toBe('не достигнута');
    });
});
