import {
    evaluateMethodologyGoal,
    goalLevelCriteria,
    goalOfType,
} from '../methodology-goal';
import type { MethodologyGoal } from '../methodology-goal.types';
import type { CheckpointResult } from '../methodology-result.types';
import type { Methodology, MethodologyCheckpoint } from '../methodology.types';

const point = (
    code: string,
    title: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

/**
 * Цель презентации: максимум — правило «клиент готов, ЛПР выяснен,
 * демонстрация назначена»; минимум — модельный пункт «назначил
 * демонстрацию». Причины: у демонстрации — потребности и ранняя цена, у
 * готовности клиента — потребности; у ЛПР записи нет (собственная ошибка).
 */
const CHECKPOINTS: MethodologyCheckpoint[] = [
    point('pres.needs', 'Выяснил рабочие задачи клиента', {
        fail: 'Не выяснил рабочие задачи клиента',
    }),
    point('pres.price_early', 'Назвал цену до показа', { kind: 'error' }),
    point('pres.demo_agreed', 'Назначил демонстрацию', {
        fail: 'Не договорился о демонстрации',
    }),
    point('pres.decision_maker', 'Выяснил, кто принимает решение'),
    point('pres.client_ready', 'Клиент согласился на счёт', {
        subject: 'client',
    }),
    point('pres.summary', 'Подвёл итог показа'),
    point('pres.goal_max', 'Цель-максимум', {
        evidence: 'fact',
        rule: [
            { op: 'checkpoint_done', checkpoint: 'pres.client_ready' },
            { op: 'checkpoint_done', checkpoint: 'pres.decision_maker' },
            { op: 'checkpoint_done', checkpoint: 'pres.demo_agreed' },
        ],
    }),
];

const GOAL: MethodologyGoal = {
    types: ['presentation'],
    title: 'Цель презентации',
    levels: [
        {
            code: 'max',
            title: 'Цель-максимум',
            text: 'Клиент готов к счёту',
            checkpoint: 'pres.goal_max',
        },
        { code: 'min', title: 'Цель-минимум', checkpoint: 'pres.demo_agreed' },
    ],
    causes: [
        {
            criterion: 'pres.demo_agreed',
            checkpoints: ['pres.needs', 'pres.price_early'],
        },
        { criterion: 'pres.client_ready', checkpoints: ['pres.needs'] },
    ],
};

const METHODOLOGY: Pick<Methodology, 'goals' | 'checkpoints'> = {
    checkpoints: CHECKPOINTS,
    goals: [GOAL],
};

type Status = CheckpointResult['status'];

const result = (
    code: string,
    status: Status,
    over: Partial<CheckpointResult> = {},
): CheckpointResult => ({
    code,
    title: code,
    status,
    mandatory: true,
    source: 'model',
    quote: null,
    startSec: null,
    endSec: null,
    ...over,
});

/** Итоги пунктов: по умолчанию всё выполнено, ошибки не было. */
const results = (
    over: Partial<Record<string, Status | CheckpointResult>> = {},
): CheckpointResult[] => {
    const base: Record<string, Status> = {
        'pres.needs': 'done',
        'pres.price_early': 'missed',
        'pres.demo_agreed': 'done',
        'pres.decision_maker': 'done',
        'pres.client_ready': 'done',
        'pres.summary': 'done',
    };
    const codes = [...new Set([...Object.keys(base), ...Object.keys(over)])];
    return codes.map(code => {
        const value = over[code] ?? base[code];
        return typeof value === 'string' ? result(code, value) : value;
    });
};

const goalOf = (items: CheckpointResult[], methodology = METHODOLOGY) =>
    evaluateMethodologyGoal(methodology, 'presentation', items);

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

    it('пропущен, не применимо и пункта нет у типа — критерий не выполнен', () => {
        const items = results({
            'pres.decision_maker': 'not_applicable',
        }).filter(item => item.code !== 'pres.client_ready');
        const goal = goalOf(items);
        expect(goal?.levels[0].criteria).toEqual([
            { checkpoint: 'pres.client_ready', met: false },
            { checkpoint: 'pres.decision_maker', met: false },
            { checkpoint: 'pres.demo_agreed', met: true },
        ]);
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

    it('невыполненный критерий важнее неизвестного: уровень не достигнут', () => {
        const goal = goalOf(
            results({
                'pres.client_ready': 'missed',
                'pres.demo_agreed': result('pres.demo_agreed', 'done', {
                    disputed: true,
                }),
            }),
        );
        expect(goal?.levels.map(level => level.achieved)).toEqual([
            false,
            null,
        ]);
        expect(goal?.achieved).toBeNull();
        expect(goal?.mainFailure?.criterion).toBe('pres.client_ready');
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

    it('первый по порядку невыполненный критерий с сработавшими причинами важнее следующей собственной ошибки', () => {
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

    it('текст причины-проверки без своей формулировки — «Не сделано: …»', () => {
        const goal = goalOf(
            results({ 'pres.demo_agreed': 'missed', 'pres.summary': 'missed' }),
            {
                checkpoints: CHECKPOINTS,
                goals: [
                    {
                        ...GOAL,
                        causes: [
                            {
                                criterion: 'pres.demo_agreed',
                                checkpoints: ['pres.summary'],
                            },
                        ],
                    },
                ],
            },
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
        const single: Pick<Methodology, 'goals' | 'checkpoints'> = {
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
