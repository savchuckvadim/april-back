import {
    parseGoalCauses,
    parseGoalLevels,
    type GoalCheckpointConfigs,
} from './methodology-goal-levels.validator';
import {
    CHECKPOINT_FAIL_MAX_LENGTH,
    GOAL_TITLE_MAX_LENGTH,
    GROUP_TITLE_MAX_LENGTH,
    type MethodologyGoal,
    type MethodologyGoalFields,
} from './methodology-goal.types';
import type {
    CheckpointKind,
    MethodologyCheckpoint,
} from './methodology.types';
import {
    isRecord,
    isUnsetText,
    limitedText,
    parseTypes,
} from './methodology-validator.util';

/**
 * Проверка новых полей конфига для блока цели (03.12.2026): `fail` пункта,
 * `groupTitles` и `goals` (уровни и причины — methodology-goal-levels.
 * validator). Ошибки копятся все сразу, по-русски, с путём до поля; лишние
 * поля отбрасываются. Нет поля, null или пусто — не задано.
 */

/**
 * Формулировка «не сделано» пункта-проверки, 1–140 знаков; у пункта-ошибки
 * запрещена — ошибку называет её title.
 */
export function parseCheckpointFail(
    input: unknown,
    path: string,
    kind: CheckpointKind | undefined,
    errors: string[],
): string | undefined {
    if (isUnsetText(input)) return undefined;
    if (kind === 'error') {
        errors.push(
            `${path}.fail: у пункта-ошибки формулировки «не сделано» нет — ошибку называет её название (title)`,
        );
        return undefined;
    }
    return limitedText(
        input,
        CHECKPOINT_FAIL_MAX_LENGTH,
        `${path}.fail`,
        'формулировка «не сделано»',
        errors,
    );
}

/**
 * Названия групп: ключ — код группы, которая есть хотя бы у одного пункта.
 * Пустое или пробельное название — «не задано»: ключ отбрасывается.
 */
function parseGroupTitles(
    input: unknown,
    checkpoints: readonly MethodologyCheckpoint[],
    errors: string[],
): Record<string, string> | undefined {
    if (input === undefined || input === null) return undefined;
    if (!isRecord(input)) {
        errors.push('groupTitles: нужен объект «код группы → название»');
        return undefined;
    }
    const groups = new Set(checkpoints.map(checkpoint => checkpoint.group));
    const titles: Record<string, string> = {};
    for (const [code, value] of Object.entries(input)) {
        const path = `groupTitles.${code}`;
        if (isUnsetText(value)) continue;
        if (!groups.has(code)) {
            errors.push(`${path}: группы «${code}» нет ни у одного пункта`);
            continue;
        }
        const title = limitedText(
            value,
            GROUP_TITLE_MAX_LENGTH,
            path,
            'название группы',
            errors,
        );
        if (title !== undefined) titles[code] = title;
    }
    return Object.keys(titles).length > 0 ? titles : undefined;
}

function parseGoal(
    item: unknown,
    path: string,
    allowedTypes: ReadonlySet<string>,
    configs: GoalCheckpointConfigs,
    errors: string[],
): MethodologyGoal | null {
    if (!isRecord(item)) {
        errors.push(`${path}: цель должна быть объектом`);
        return null;
    }
    const types = [
        ...new Set(
            parseTypes(item.types, `${path}.types`, allowedTypes, errors),
        ),
    ];
    const title = limitedText(
        item.title,
        GOAL_TITLE_MAX_LENGTH,
        `${path}.title`,
        'заголовок цели',
        errors,
    );
    const { levels, criteria } = parseGoalLevels(
        item.levels,
        `${path}.levels`,
        types,
        configs,
        errors,
    );
    const causes = parseGoalCauses(
        item.causes,
        `${path}.causes`,
        types,
        criteria,
        configs,
        errors,
    );
    const goal: MethodologyGoal = { types, title: title ?? '', levels };
    if (causes !== undefined) goal.causes = causes;
    return goal;
}

/** Цели по типам звонков: у типа — не больше одной цели. */
function parseGoals(
    input: unknown,
    allowedTypes: ReadonlySet<string>,
    configs: GoalCheckpointConfigs,
    errors: string[],
): MethodologyGoal[] | undefined {
    if (input === undefined || input === null) return undefined;
    if (!Array.isArray(input)) {
        errors.push('goals: нужен список целей по типам звонков');
        return undefined;
    }
    const owners = new Map<string, number>();
    const goals: MethodologyGoal[] = [];
    input.forEach((item: unknown, index) => {
        const path = `goals[${index}]`;
        const goal = parseGoal(item, path, allowedTypes, configs, errors);
        if (goal === null) return;
        for (const type of goal.types) {
            const owner = owners.get(type);
            if (owner === undefined) {
                owners.set(type, index);
                continue;
            }
            errors.push(
                `${path}.types: у типа «${type}» уже есть цель goals[${owner}] — у типа не больше одной цели`,
            );
        }
        goals.push(goal);
    });
    return goals.length > 0 ? goals : undefined;
}

/**
 * Новые поля верхнего уровня: названия групп и цели. В итог — только
 * заданные: у конфига без них ключей нет.
 */
export function parseGoalFields(
    input: Record<string, unknown>,
    allowedTypes: ReadonlySet<string>,
    checkpoints: readonly MethodologyCheckpoint[],
    errors: string[],
): MethodologyGoalFields {
    const configs = new Map(
        checkpoints.map(checkpoint => [checkpoint.code, checkpoint]),
    );
    const groupTitles = parseGroupTitles(
        input.groupTitles,
        checkpoints,
        errors,
    );
    const goals = parseGoals(input.goals, allowedTypes, configs, errors);
    return {
        ...(groupTitles !== undefined ? { groupTitles } : {}),
        ...(goals !== undefined ? { goals } : {}),
    };
}
