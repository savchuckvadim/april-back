import { evaluateMethodologyGoal } from '../methodology-goal';
import type { MethodologyGoal } from '../methodology-goal.types';
import type { CheckpointResult } from '../methodology-result.types';
import type { Methodology, MethodologyCheckpoint } from '../methodology.types';

/**
 * Цель презентации для тестов расчёта цели: максимум — правило «клиент
 * готов, ЛПР выяснен, демонстрация назначена»; минимум — модельный пункт
 * «назначил демонстрацию». Причины: у демонстрации — потребности и ранняя
 * цена, у готовности клиента — потребности; у ЛПР записи нет (собственная
 * ошибка менеджера).
 */

export const point = (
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

export const CHECKPOINTS: MethodologyCheckpoint[] = [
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

export const GOAL: MethodologyGoal = {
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

export type GoalMethodology = Pick<Methodology, 'goals' | 'checkpoints'>;

export const METHODOLOGY: GoalMethodology = {
    checkpoints: CHECKPOINTS,
    goals: [GOAL],
};

/** Та же методика с подменой полей цели. */
export const withGoal = (over: Partial<MethodologyGoal>): GoalMethodology => ({
    checkpoints: CHECKPOINTS,
    goals: [{ ...GOAL, ...over }],
});

type Status = CheckpointResult['status'];

export const result = (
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
export const results = (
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

/** Итоги без пункта (модель его не вернула). */
export const without = (
    items: readonly CheckpointResult[],
    code: string,
): CheckpointResult[] => items.filter(item => item.code !== code);

export const goalOf = (
    items: CheckpointResult[],
    methodology: GoalMethodology = METHODOLOGY,
) => evaluateMethodologyGoal(methodology, 'presentation', items);
