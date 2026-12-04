import {
    GOAL_OUTCOME,
    goalAnalysis,
    methodologyOf,
    rowOf,
} from './call-page-goal.fixture';

/** Разбор с подменой уровней цели (achieved) и итога. */
const withLevels = (
    achieved: string | null,
    levels: (boolean | null)[],
    mainFailure: unknown = null,
) =>
    goalAnalysis({
        goal: {
            ...GOAL_OUTCOME,
            achieved,
            levels: GOAL_OUTCOME.levels.map((level, index) => ({
                ...level,
                achieved: levels[index],
            })),
            mainFailure,
        },
    });

describe('страница звонка: блок цели', () => {
    const methodology = methodologyOf(goalAnalysis());

    it('цель: заголовок, тон и итог; уровни с подписями, описанием и счётом', () => {
        expect(methodology.goal).toMatchObject({
            title: 'Цель презентации',
            tone: 'bad',
            statusTitle: 'Цель не достигнута',
        });
        expect(
            methodology.goal?.levels.map(level => [
                level.code,
                level.title,
                level.text,
                level.achieved,
                level.tone,
                level.statusTitle,
                level.met,
                level.total,
            ]),
        ).toEqual([
            [
                'max',
                'Цель-максимум',
                'Клиент готов к счёту',
                false,
                'bad',
                'не достигнута',
                1,
                2,
            ],
            ['min', 'Цель-минимум', null, false, 'bad', 'не достигнута', 0, 1],
        ]);
    });

    it('критерии: название и цитата пункта, тон, подсветка — та же, что у строки пункта', () => {
        const [max] = methodology.goal?.levels ?? [];
        const ready = rowOf(methodology, 'Клиент согласился на счёт');
        expect(ready.highlightId).not.toBeNull();
        expect(max.criteria).toEqual([
            {
                title: 'Клиент согласился на счёт',
                met: true,
                tone: 'good',
                quote: 'выставляйте счёт, нам подходит',
                highlightId: ready.highlightId,
                mainFailure: false,
            },
            {
                title: 'Назначил демонстрацию',
                met: false,
                tone: 'bad',
                quote: null,
                highlightId: rowOf(methodology, 'Назначил демонстрацию')
                    .highlightId,
                mainFailure: false,
            },
        ]);
        expect(max.criteria[1].highlightId).toBeNull();
    });

    it('главный прокол помечен только у критерия своего уровня', () => {
        const [max, min] = methodology.goal?.levels ?? [];
        expect(max.criteria.map(item => item.mainFailure)).toEqual([
            false,
            false,
        ]);
        expect(min.criteria).toEqual([
            expect.objectContaining({
                title: 'Назначил демонстрацию',
                mainFailure: true,
            }),
        ]);
    });

    it('прокол: уровень, формулировка, причины с цитатой и подсветкой строки пункта', () => {
        const price = rowOf(methodology, 'Назвал цену до показа');
        expect(price.highlightId).not.toBeNull();
        expect(methodology.goal?.mainFailure).toEqual({
            levelCode: 'min',
            levelTitle: 'Цель-минимум',
            text: 'Не договорился о демонстрации',
            causes: [
                {
                    text: 'Не выяснил рабочие задачи',
                    quote: null,
                    highlightId: null,
                },
                {
                    text: 'Назвал цену до показа',
                    quote: 'Стоит сто двадцать тысяч в год',
                    highlightId: price.highlightId,
                },
            ],
            circumstances: false,
        });
    });

    it('«обстоятельства клиента» — из итога методики; в старой записи без признака — по пустым причинам', () => {
        const fromOutcome = methodologyOf(
            withLevels(null, [false, false], {
                ...GOAL_OUTCOME.mainFailure,
                causes: [],
                circumstances: true,
            }),
        );
        expect(fromOutcome.goal?.mainFailure?.circumstances).toBe(true);
        const ownError = methodologyOf(
            withLevels(null, [false, false], {
                ...GOAL_OUTCOME.mainFailure,
                causes: [],
                circumstances: false,
            }),
        );
        expect(ownError.goal?.mainFailure).toMatchObject({
            causes: [],
            circumstances: false,
        });
        const legacy = methodologyOf(
            withLevels(null, [false, false], {
                level: 'min',
                criterion: 'pres.demo_agreed',
                text: 'Не договорился о демонстрации',
                causes: [],
            }),
        );
        expect(legacy.goal?.mainFailure?.circumstances).toBe(true);
    });

    it('критерий, которого нет среди строк пунктов, подписан «Пункт методики», а не кодом', () => {
        const goal = methodologyOf(
            goalAnalysis({
                goal: {
                    ...GOAL_OUTCOME,
                    levels: [
                        {
                            ...GOAL_OUTCOME.levels[1],
                            criteria: [
                                { checkpoint: 'pres.unknown', met: null },
                            ],
                        },
                    ],
                    mainFailure: null,
                },
            }),
        ).goal;
        expect(goal?.levels[0].criteria).toEqual([
            {
                title: 'Пункт методики',
                met: null,
                tone: 'neutral',
                quote: null,
                highlightId: null,
                mainFailure: false,
            },
        ]);
    });

    it('тон и итог: старший уровень — good, младший — warn, не все оценены — neutral', () => {
        expect(
            methodologyOf(withLevels('max', [true, true])).goal,
        ).toMatchObject({
            tone: 'good',
            statusTitle: 'Цель-максимум: достигнута',
            mainFailure: null,
        });
        const junior = methodologyOf(withLevels('min', [false, true])).goal;
        expect(junior).toMatchObject({
            tone: 'warn',
            statusTitle: 'Цель-минимум: достигнута',
        });
        expect(
            junior?.levels.map(level => [level.tone, level.statusTitle]),
        ).toEqual([
            ['bad', 'не достигнута'],
            ['good', 'достигнута'],
        ]);
        const unknown = methodologyOf(withLevels(null, [false, null])).goal;
        expect(unknown).toMatchObject({
            tone: 'neutral',
            statusTitle: 'Цель не определена: не все критерии удалось оценить',
        });
        expect(unknown?.levels[1]).toMatchObject({
            tone: 'neutral',
            statusTitle: 'не определить',
            achieved: null,
        });
    });
});
