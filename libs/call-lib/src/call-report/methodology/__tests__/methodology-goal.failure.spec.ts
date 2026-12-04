import {
    CHECKPOINTS,
    goalOf,
    result,
    results,
    withGoal,
    type GoalMethodology,
} from './methodology-goal.fixture';

describe('evaluateMethodologyGoal: главный прокол', () => {
    it('целевой уровень — младший недостигнутый; причины по порядку конфига с текстами', () => {
        const goal = goalOf(
            results({
                'pres.client_ready': 'missed',
                'pres.demo_agreed': 'missed',
                'pres.needs': 'missed',
                // Ошибка была.
                'pres.price_early': 'done',
            }),
        );
        expect(goal?.achieved).toBeNull();
        expect(goal?.mainFailure).toEqual({
            level: 'min',
            criterion: 'pres.demo_agreed',
            text: 'Не договорился о демонстрации',
            causes: [
                {
                    checkpoint: 'pres.needs',
                    text: 'Не выяснил рабочие задачи клиента',
                },
                {
                    checkpoint: 'pres.price_early',
                    text: 'Назвал цену до показа',
                },
            ],
            circumstances: false,
        });
    });

    it('причина-проверка — пропуск, причина-ошибка — допущена; неизвестный вердикт причиной не считается', () => {
        const goal = goalOf(
            results({
                'pres.demo_agreed': 'missed',
                // Проверка выполнена — не причина.
                'pres.needs': 'done',
                // Ошибка «была», но спорно — не причина.
                'pres.price_early': result('pres.price_early', 'done', {
                    kind: 'error',
                    disputed: true,
                }),
            }),
        );
        expect(goal?.mainFailure).toMatchObject({
            criterion: 'pres.demo_agreed',
            causes: [],
            circumstances: true,
        });
    });

    it('критерий о менеджере с записью в causes, где ни одна причина не сработала, — «обстоятельства клиента»', () => {
        const goal = goalOf(results({ 'pres.demo_agreed': 'missed' }));
        expect(goal?.mainFailure).toEqual({
            level: 'min',
            criterion: 'pres.demo_agreed',
            text: 'Не договорился о демонстрации',
            causes: [],
            circumstances: true,
        });
    });

    it('собственная ошибка менеджера: критерий о менеджере без записи в causes — прокол без причин', () => {
        const goal = goalOf(
            results({
                // Клиент не согласился, причины не сработали.
                'pres.client_ready': 'missed',
                // ЛПР не выяснен — записи причин нет.
                'pres.decision_maker': 'missed',
            }),
        );
        expect(goal?.achieved).toBe('min');
        expect(goal?.mainFailure).toEqual({
            level: 'max',
            criterion: 'pres.decision_maker',
            text: 'Не выполнено: Выяснил, кто принимает решение',
            causes: [],
            circumstances: false,
        });
    });

    it('критерий о клиенте без записи в causes — не собственная ошибка: «обстоятельства клиента»', () => {
        const goal = goalOf(
            results({ 'pres.client_ready': 'missed' }),
            withGoal({
                causes: [
                    {
                        criterion: 'pres.demo_agreed',
                        checkpoints: ['pres.needs'],
                    },
                ],
            }),
        );
        expect(goal?.mainFailure).toEqual({
            level: 'max',
            criterion: 'pres.client_ready',
            text: 'Не выполнено: Клиент согласился на счёт',
            causes: [],
            circumstances: true,
        });
    });

    it('первый по порядку невыполненный критерий со сработавшими причинами важнее следующей собственной ошибки', () => {
        const goal = goalOf(
            results({
                'pres.client_ready': 'missed',
                'pres.decision_maker': 'missed',
                'pres.needs': 'missed',
            }),
        );
        expect(goal?.mainFailure).toMatchObject({
            level: 'max',
            criterion: 'pres.client_ready',
            text: 'Не выполнено: Клиент согласился на счёт',
            causes: [
                {
                    checkpoint: 'pres.needs',
                    text: 'Не выяснил рабочие задачи клиента',
                },
            ],
            circumstances: false,
        });
    });

    it('ни причин, ни собственной ошибки — первый невыполненный критерий, «обстоятельства клиента»', () => {
        const goal = goalOf(results({ 'pres.client_ready': 'missed' }));
        expect(goal?.mainFailure).toMatchObject({
            criterion: 'pres.client_ready',
            causes: [],
            circumstances: true,
        });
    });

    it('смесь «не выполнен» и «не определить»: уровень не достигнут, прокол — только среди невыполненных', () => {
        const goal = goalOf(
            results({
                // Не определить: собственная ошибка по нему не считается.
                'pres.client_ready': 'not_applicable',
                'pres.decision_maker': 'not_applicable',
                'pres.demo_agreed': 'missed',
            }),
        );
        expect(goal?.levels[0]).toMatchObject({
            achieved: false,
            criteria: [
                { checkpoint: 'pres.client_ready', met: null },
                { checkpoint: 'pres.decision_maker', met: null },
                { checkpoint: 'pres.demo_agreed', met: false },
            ],
        });
        expect(goal?.mainFailure).toMatchObject({
            level: 'min',
            criterion: 'pres.demo_agreed',
        });

        const onlyMax = goalOf(
            results({
                'pres.client_ready': 'missed',
                'pres.decision_maker': 'not_applicable',
            }),
        );
        expect(onlyMax?.levels[0].achieved).toBe(false);
        expect(onlyMax?.mainFailure).toMatchObject({
            level: 'max',
            criterion: 'pres.client_ready',
            circumstances: true,
        });
    });

    it('текст причины-проверки без своей формулировки — «Не сделано: …»', () => {
        const goal = goalOf(
            results({ 'pres.demo_agreed': 'missed', 'pres.summary': 'missed' }),
            withGoal({
                causes: [
                    {
                        criterion: 'pres.demo_agreed',
                        checkpoints: ['pres.summary'],
                    },
                ],
            }),
        );
        expect(goal?.mainFailure?.causes).toEqual([
            {
                checkpoint: 'pres.summary',
                text: 'Не сделано: Подвёл итог показа',
            },
        ]);
    });

    it('старший уровень достигнут — прокола нет; ни один не провален наверняка — тоже нет', () => {
        expect(goalOf(results())?.mainFailure).toBeNull();
        const unknown = goalOf(
            results({
                'pres.client_ready': result('pres.client_ready', 'done', {
                    disputed: true,
                }),
            }),
        );
        expect(unknown?.levels.map(level => level.achieved)).toEqual([
            null,
            true,
        ]);
        expect(unknown?.achieved).toBe('min');
        expect(unknown?.mainFailure).toBeNull();
    });

    it('один уровень: достигнут — без прокола; не достигнут — прокол на нём', () => {
        const single: GoalMethodology = {
            checkpoints: CHECKPOINTS,
            goals: [
                {
                    types: ['presentation'],
                    title: 'Цель показа',
                    levels: [
                        {
                            code: 'base',
                            title: 'Демонстрация',
                            checkpoint: 'pres.demo_agreed',
                        },
                    ],
                },
            ],
        };
        expect(goalOf(results(), single)).toMatchObject({
            achieved: 'base',
            mainFailure: null,
        });
        expect(
            goalOf(results({ 'pres.demo_agreed': 'missed' }), single),
        ).toMatchObject({
            achieved: null,
            mainFailure: {
                level: 'base',
                criterion: 'pres.demo_agreed',
                causes: [],
                // Записи причин нет, пункт о менеджере — собственная ошибка.
                circumstances: false,
            },
        });
    });
});
