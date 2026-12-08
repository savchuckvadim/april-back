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

    /** Старший уровень фикстуры и уровень КП, до которого разговор не дошёл. */
    const withUnreachedJunior = (senior: Record<string, unknown>) =>
        methodologyOf(
            goalAnalysis({
                checkpoints: [...GOAL_CHECKPOINTS, ...KP_POINTS],
                goal: {
                    ...GOAL_OUTCOME,
                    levels: [senior, KP_LEVEL],
                    mainFailure: null,
                },
            }),
        ).goal;

    it('старший уровень провален, до младшего не дошли — «Цель не достигнута»', () => {
        // Холодный звонок без названной цены: показ не назначен, уровень
        // «обсуждение КП» пуст и скрыт — итог цели он не размывает.
        const goal = withUnreachedJunior(GOAL_OUTCOME.levels[0]);
        expect(goal).toMatchObject({
            tone: 'bad',
            statusTitle: 'Цель не достигнута',
        });
        expect(goal?.levels.map(level => level.code)).toEqual(['max']);
        expect(goal?.levels[0].statusTitle).toBe('не достигнута');
    });

    it('старший уровень без итога, до младшего не дошли — «не определена»', () => {
        const goal = withUnreachedJunior({
            ...GOAL_OUTCOME.levels[0],
            achieved: null,
        });
        expect(goal).toMatchObject({
            tone: 'neutral',
            statusTitle: 'Цель не определена: не все критерии удалось оценить',
        });
    });
});
