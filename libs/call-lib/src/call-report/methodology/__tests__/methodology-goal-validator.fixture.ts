import { parseMethodology } from '../methodology.validator';

/**
 * Сырой конфиг методики с целью — заготовки тестов валидатора блока цели
 * (как его шлёт админка): пункты презентации и уточнения, цель на оба
 * типа с максимумом-правилом и минимумом-пунктом.
 */

/** Пункт презентации и уточнения с заданными полями. */
export const point = (
    code: string,
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation', 'refine'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

/** Правило «все пункты выполнены» — для пунктов уровня. */
const doneRule = (codes: string[]) =>
    codes.map(code => ({ op: 'checkpoint_done', checkpoint: code }));

export const CHECKPOINTS: Record<string, unknown>[] = [
    point('pres.needs', { group: 'needs', fail: 'Не выяснил задачи' }),
    point('pres.price_early', { kind: 'error', group: 'demo' }),
    point('pres.demo_agreed', { group: 'demo' }),
    point('pres.client_ready', { subject: 'client' }),
    point('pres.presentation_only', { types: ['presentation'] }),
    point('pres.refine_only', { types: ['refine'] }),
    point('pres.goal_max', {
        evidence: 'fact',
        rule: doneRule(['pres.client_ready', 'pres.demo_agreed']),
    }),
    point('pres.rule_fact', {
        evidence: 'fact',
        rule: [
            { op: 'checkpoint_done', checkpoint: 'pres.needs' },
            { op: 'is', field: 'needsFound', value: true },
        ],
    }),
    // Критерий-ошибка: «ошибки не было» читалось бы как невыполненный критерий.
    point('pres.goal_error_criterion', {
        evidence: 'fact',
        rule: doneRule(['pres.demo_agreed', 'pres.price_early']),
    }),
    // Критерий только презентации: на уточнении уровень недостижим.
    point('pres.goal_type_criterion', {
        evidence: 'fact',
        rule: doneRule(['pres.presentation_only']),
    }),
];

export const GOAL: Record<string, unknown> = {
    types: ['presentation', 'refine'],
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
    ],
};

export const config = (
    over: Record<string, unknown> = {},
    checkpoints: Record<string, unknown>[] = CHECKPOINTS,
): Record<string, unknown> => ({
    code: 'goal-test',
    title: 'Разбор от цели',
    version: '1.0.0',
    types: ['presentation', 'refine', 'cold'],
    checkpoints,
    ...over,
});

export const errorsOf = (input: unknown): string[] => {
    const result = parseMethodology(input);
    return result.ok ? [] : result.errors;
};

/** Цель с подменой полей. */
export const goal = (over: Record<string, unknown> = {}) => ({
    ...GOAL,
    ...over,
});

/** Первый уровень цели как есть. */
export const MAX_LEVEL = (GOAL.levels as Record<string, unknown>[])[0];

/** Цель с подменой полей второго уровня. */
export const withMinLevel = (over: Record<string, unknown>) =>
    goal({
        levels: [
            MAX_LEVEL,
            {
                code: 'min',
                title: 'Цель-минимум',
                checkpoint: 'pres.demo_agreed',
                ...over,
            },
        ],
    });

/** Ошибки конфига с одной целью. */
export const goalErrorsOf = (over: Record<string, unknown>): string[] =>
    errorsOf(config({ goals: [goal(over)] }));
