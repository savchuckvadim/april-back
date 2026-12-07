import {
    GOAL_CHECKPOINTS,
    GOAL_OUTCOME,
    goalAnalysis,
    methodologyOf,
    rowOf,
} from './call-page-goal.fixture';

/**
 * Показ уровней цели (07.12.2026): пустой младший уровень (все критерии
 * «неприменимо») не выводится; пункт-уровень цели («Цель-максимум: …») в
 * списке пунктов — только выполненный. Сохранённый итог не меняется.
 */

const point = (
    code: string,
    title: string,
    status: string,
    over: Record<string, unknown> = {},
) => ({
    code,
    title,
    status,
    mandatory: false,
    quote: null,
    startSec: null,
    endSec: null,
    ...over,
});

/** Критерии младшего уровня холодного звонка «обсуждение КП без показа». */
const KP_POINTS = [
    point('kp.price', 'Назвал цену', 'not_applicable', { group: 'kp' }),
    point('kp.decision', 'Выяснил, как принимается решение', 'not_applicable', {
        group: 'kp',
    }),
];

const KP_LEVEL = {
    code: 'kp',
    title: 'Обсуждение КП без показа',
    achieved: null,
    criteria: [
        { checkpoint: 'kp.price', met: null },
        { checkpoint: 'kp.decision', met: null },
    ],
    met: 0,
    total: 2,
};

/** Разбор: старший уровень — как в фикстуре, младший — уровень КП. */
const withJunior = (
    points: readonly Record<string, unknown>[] = KP_POINTS,
    level: Record<string, unknown> = KP_LEVEL,
) =>
    goalAnalysis({
        checkpoints: [...GOAL_CHECKPOINTS, ...points],
        goal: {
            ...GOAL_OUTCOME,
            levels: [GOAL_OUTCOME.levels[0], level],
            mainFailure: null,
        },
    });

describe('страница звонка: пустой младший уровень цели', () => {
    it('все критерии младшего уровня «неприменимо» — уровня и его критериев в блоке нет', () => {
        const goal = methodologyOf(withJunior()).goal;
        expect(goal?.levels.map(level => level.code)).toEqual(['max']);
    });

    it('один критерий выполнен — уровень показан', () => {
        const goal = methodologyOf(
            withJunior([{ ...KP_POINTS[0], status: 'done' }, KP_POINTS[1]], {
                ...KP_LEVEL,
                criteria: [
                    { checkpoint: 'kp.price', met: true },
                    { checkpoint: 'kp.decision', met: null },
                ],
            }),
        ).goal;
        expect(goal?.levels.map(level => level.code)).toEqual(['max', 'kp']);
        expect(goal?.levels[1].criteria).toHaveLength(2);
    });

    it('старший уровень достигнут — младший не показан, даже с критериями', () => {
        const goal = methodologyOf(
            goalAnalysis({
                checkpoints: [
                    ...GOAL_CHECKPOINTS,
                    { ...KP_POINTS[0], status: 'done' },
                    { ...KP_POINTS[1], status: 'missed' },
                ],
                goal: {
                    ...GOAL_OUTCOME,
                    levels: [
                        { ...GOAL_OUTCOME.levels[0], achieved: true },
                        {
                            ...KP_LEVEL,
                            achieved: false,
                            criteria: [
                                { checkpoint: 'kp.price', met: true },
                                { checkpoint: 'kp.decision', met: false },
                            ],
                        },
                    ],
                    achieved: GOAL_OUTCOME.levels[0].code,
                    mainFailure: null,
                },
            }),
        ).goal;
        expect(goal?.levels.map(level => level.code)).toEqual(['max']);
    });

    it('спорный пункт или пункт без строки — не «неприменимо»: уровень показан', () => {
        const unknownRow = methodologyOf(
            withJunior(KP_POINTS, {
                ...KP_LEVEL,
                criteria: [
                    ...KP_LEVEL.criteria,
                    { checkpoint: 'kp.unknown', met: null },
                ],
            }),
        ).goal;
        expect(unknownRow?.levels).toHaveLength(2);
        const unstable = methodologyOf(
            withJunior([{ ...KP_POINTS[0], unstable: true }, KP_POINTS[1]]),
        ).goal;
        expect(unstable?.levels).toHaveLength(2);
    });

    it('старший уровень со всеми «неприменимо» (обрыв связи) — показан', () => {
        const goal = methodologyOf(
            goalAnalysis({
                checkpoints: [...GOAL_CHECKPOINTS, ...KP_POINTS],
                goal: {
                    ...GOAL_OUTCOME,
                    levels: [KP_LEVEL],
                    mainFailure: null,
                },
            }),
        ).goal;
        expect(goal?.levels.map(level => level.code)).toEqual(['kp']);
        expect(goal?.levels[0].criteria).toHaveLength(2);
    });

    it('цель презентации max/min с применимыми критериями — оба уровня, как раньше', () => {
        const methodology = methodologyOf(goalAnalysis());
        expect(methodology.goal?.levels.map(level => level.code)).toEqual([
            'max',
            'min',
        ]);
        expect(methodology.checkpoints.map(row => row.title)).toEqual(
            GOAL_CHECKPOINTS.map(item => item.title),
        );
    });
});

describe('страница звонка: пункт-уровень цели в списке пунктов', () => {
    const levelPoint = (status: string) =>
        point(
            'pres.goal.max',
            'Цель-максимум: клиент хочет Гарант, принял цену и ждёт счёт',
            status,
            { badge: 'Цель-максимум достигнута' },
        );
    const analysisWith = (status: string, goal: unknown = GOAL_OUTCOME) =>
        goalAnalysis({
            checkpoints: [...GOAL_CHECKPOINTS, levelPoint(status)],
            goal,
        });

    it.each(['missed', 'not_applicable'])(
        'уровень «%s» — пункта в списке нет, счётчики прежние',
        status => {
            const methodology = methodologyOf(analysisWith(status));
            expect(
                methodology.checkpoints.some(row =>
                    row.title.startsWith('Цель-максимум:'),
                ),
            ).toBe(false);
            expect(methodology.checkpoints).toHaveLength(
                GOAL_CHECKPOINTS.length,
            );
            expect([
                methodology.checkpointsDone,
                methodology.checkpointsTotal,
            ]).toEqual([2, 4]);
        },
    );

    it('уровень выполнен — пункт в списке, с бейджем', () => {
        const methodology = methodologyOf(analysisWith('done'));
        const row = rowOf(
            methodology,
            'Цель-максимум: клиент хочет Гарант, принял цену и ждёт счёт',
        );
        expect(row.badge).toBe('Цель-максимум достигнута');
        expect(row.status).toBe('done');
    });

    it('методика без цели — список прежний, пункт «Цель-максимум: …» на месте', () => {
        const methodology = methodologyOf(analysisWith('missed', null));
        expect(methodology.goal).toBeUndefined();
        expect(methodology.checkpoints.map(row => row.title)).toEqual([
            ...GOAL_CHECKPOINTS.map(item => item.title),
            'Цель-максимум: клиент хочет Гарант, принял цену и ждёт счёт',
        ]);
    });

    it('пункт с группой и названием «Цель-…: …» — обычный пункт, остаётся', () => {
        const methodology = methodologyOf(
            goalAnalysis({
                checkpoints: [
                    ...GOAL_CHECKPOINTS,
                    point('x', 'Цель-минимум: что-то своё', 'missed', {
                        group: 'closing',
                    }),
                ],
            }),
        );
        expect(rowOf(methodology, 'Цель-минимум: что-то своё').status).toBe(
            'missed',
        );
    });
});
