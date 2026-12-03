import { goalLevelCriteria } from './methodology-goal';
import {
    GOAL_CAUSES_MAX,
    GOAL_LEVEL_TEXT_MAX_LENGTH,
    GOAL_LEVEL_TITLE_MAX_LENGTH,
    GOAL_LEVELS_MAX,
    type MethodologyGoalCauses,
    type MethodologyGoalLevel,
} from './methodology-goal.types';
import {
    CHECKPOINT_CODE_PATTERN,
    checkpointKindOf,
    type MethodologyCheckpoint,
} from './methodology.types';
import {
    isRecord,
    isUnsetText,
    limitedText,
    text,
} from './methodology-validator.util';

/**
 * Проверка уровней цели и причин по критериям — вынесена из
 * methodology-goal.validator по лимиту файла. Ошибки копятся все сразу,
 * по-русски, с путём до поля; лишние поля отбрасываются.
 */

/** Пункты методики по коду. */
export type GoalCheckpointConfigs = ReadonlyMap<string, MethodologyCheckpoint>;

/** Пункт применим к типу звонка. */
const appliesTo = (checkpoint: MethodologyCheckpoint, type: string): boolean =>
    (checkpoint.types as readonly string[]).includes(type);

/**
 * Пункт, по которому судится уровень (сам пункт уровня или критерий его
 * правила): существует, не ошибка, применим ко всем типам цели. Ошибка —
 * «ошибки не было» читалась бы как невыполненный критерий; пункт не того
 * типа делает уровень недостижимым. Возвращает пункт или undefined.
 */
function levelPointOf(
    code: string,
    path: string,
    types: readonly string[],
    configs: GoalCheckpointConfigs,
    errors: string[],
): MethodologyCheckpoint | undefined {
    const checkpoint = configs.get(code);
    if (checkpoint === undefined) {
        errors.push(
            `${path}: пункт «${code}» не найден среди пунктов методики`,
        );
        return undefined;
    }
    if (checkpointKindOf(checkpoint) === 'error') {
        errors.push(
            `${path}: «${code}» — пункт-ошибка; уровень цели достигается выполненной проверкой`,
        );
    }
    for (const type of types.filter(type => !appliesTo(checkpoint, type))) {
        errors.push(
            `${path}: пункт «${code}» не относится к типу «${type}» — пункт уровня должен относиться ко всем типам цели`,
        );
    }
    return checkpoint;
}

/**
 * Пункт уровня: проверки levelPointOf; у правила все условия —
 * checkpoint_done, и каждый их пункт-критерий проверяется так же, как сам
 * пункт уровня. Возвращает пункт или undefined.
 */
function levelCheckpointOf(
    input: unknown,
    path: string,
    types: readonly string[],
    configs: GoalCheckpointConfigs,
    errors: string[],
): MethodologyCheckpoint | undefined {
    const code = text(input);
    if (code === null) {
        errors.push(`${path}: нужен код пункта уровня`);
        return undefined;
    }
    const checkpoint = levelPointOf(code, path, types, configs, errors);
    const rule = checkpoint?.rule;
    if (checkpoint === undefined || rule === undefined) return checkpoint;
    rule.forEach((condition, index) => {
        if (condition.op === 'checkpoint_done') return;
        errors.push(
            `${path}: у правила пункта «${code}» условие [${index}] — ${condition.op}; ` +
                'критерии уровня — только условия checkpoint_done',
        );
    });
    for (const criterion of goalLevelCriteria(checkpoint)) {
        if (criterion !== code) {
            levelPointOf(criterion, path, types, configs, errors);
        }
    }
    return checkpoint;
}

/** Уровень цели; не объект — null. Критерии уровня копятся в `criteria`. */
function parseLevel(
    item: unknown,
    at: string,
    types: readonly string[],
    configs: GoalCheckpointConfigs,
    criteria: Set<string>,
    errors: string[],
): MethodologyGoalLevel | null {
    if (!isRecord(item)) {
        errors.push(`${at}: уровень должен быть объектом`);
        return null;
    }
    const code = text(item.code);
    if (code === null || !CHECKPOINT_CODE_PATTERN.test(code)) {
        errors.push(
            `${at}.code: код уровня — строчные латинские буквы, цифры, точка, подчёркивание, дефис; первым символом буква`,
        );
    }
    const title = limitedText(
        item.title,
        GOAL_LEVEL_TITLE_MAX_LENGTH,
        `${at}.title`,
        'название уровня',
        errors,
    );
    const checkpoint = levelCheckpointOf(
        item.checkpoint,
        `${at}.checkpoint`,
        types,
        configs,
        errors,
    );
    if (checkpoint !== undefined) {
        goalLevelCriteria(checkpoint).forEach(criterion =>
            criteria.add(criterion),
        );
    }
    const level: MethodologyGoalLevel = {
        code: code ?? '',
        title: title ?? '',
        checkpoint: checkpoint?.code ?? '',
    };
    if (!isUnsetText(item.text)) {
        const levelText = limitedText(
            item.text,
            GOAL_LEVEL_TEXT_MAX_LENGTH,
            `${at}.text`,
            'уровень словами клиента',
            errors,
        );
        if (levelText !== undefined) level.text = levelText;
    }
    return level;
}

/**
 * Уровни цели: от 1 до GOAL_LEVELS_MAX, коды уникальны внутри цели.
 * Возвращает уровни и коды всех критериев этих уровней.
 */
export function parseGoalLevels(
    input: unknown,
    path: string,
    types: readonly string[],
    configs: GoalCheckpointConfigs,
    errors: string[],
): { levels: MethodologyGoalLevel[]; criteria: Set<string> } {
    const levels: MethodologyGoalLevel[] = [];
    const criteria = new Set<string>();
    if (
        !Array.isArray(input) ||
        input.length === 0 ||
        input.length > GOAL_LEVELS_MAX
    ) {
        errors.push(
            `${path}: нужен список уровней — от 1 до ${GOAL_LEVELS_MAX}`,
        );
        return { levels, criteria };
    }
    const seen = new Set<string>();
    input.forEach((item: unknown, index) => {
        const at = `${path}[${index}]`;
        const level = parseLevel(item, at, types, configs, criteria, errors);
        if (level === null) return;
        if (level.code !== '' && seen.has(level.code)) {
            errors.push(`${at}.code: уровень «${level.code}» повторяется`);
        }
        seen.add(level.code);
        levels.push(level);
    });
    return { levels, criteria };
}

/**
 * Пункты-причины критерия: 1–12 существующих пунктов без повторов, каждый
 * применим хотя бы к одному типу цели и не сам критерий.
 */
function parseCauseCheckpoints(
    input: unknown,
    path: string,
    criterion: string | null,
    types: readonly string[],
    configs: GoalCheckpointConfigs,
    errors: string[],
): string[] {
    if (
        !Array.isArray(input) ||
        input.length === 0 ||
        input.length > GOAL_CAUSES_MAX
    ) {
        errors.push(
            `${path}: нужен список пунктов-причин — от 1 до ${GOAL_CAUSES_MAX}`,
        );
        return [];
    }
    const codes: string[] = [];
    input.forEach((item: unknown, index) => {
        const at = `${path}[${index}]`;
        const code = text(item);
        const checkpoint = code === null ? undefined : configs.get(code);
        if (code === null || checkpoint === undefined) {
            errors.push(
                code === null
                    ? `${at}: нужен код пункта-причины`
                    : `${at}: пункт «${code}» не найден среди пунктов методики`,
            );
        } else if (code === criterion) {
            errors.push(
                `${at}: «${code}» — сам критерий, причиной себе он быть не может`,
            );
        } else if (codes.includes(code)) {
            errors.push(`${at}: пункт «${code}» повторяется`);
        } else if (
            // Типов цели нет — ошибка уже есть у types, без повторов здесь.
            types.length > 0 &&
            !types.some(type => appliesTo(checkpoint, type))
        ) {
            errors.push(
                `${at}: пункт «${code}» не относится ни к одному типу цели`,
            );
        } else {
            codes.push(code);
        }
    });
    return codes;
}

/**
 * Причины по критериям: критерий — один из критериев уровней этой цели,
 * у критерия одна запись. Нет или пусто — не заданы.
 */
export function parseGoalCauses(
    input: unknown,
    path: string,
    types: readonly string[],
    criteria: ReadonlySet<string>,
    configs: GoalCheckpointConfigs,
    errors: string[],
): MethodologyGoalCauses[] | undefined {
    if (input === undefined || input === null) return undefined;
    if (!Array.isArray(input)) {
        errors.push(`${path}: нужен список причин по критериям`);
        return undefined;
    }
    const seen = new Set<string>();
    const causes: MethodologyGoalCauses[] = [];
    input.forEach((item: unknown, index) => {
        const at = `${path}[${index}]`;
        if (!isRecord(item)) {
            errors.push(`${at}: запись причин должна быть объектом`);
            return;
        }
        const criterion = text(item.criterion);
        if (criterion === null) {
            errors.push(`${at}.criterion: нужен код пункта-критерия`);
        } else if (!criteria.has(criterion)) {
            errors.push(
                `${at}.criterion: «${criterion}» — не критерий ни одного уровня этой цели`,
            );
        } else if (seen.has(criterion)) {
            errors.push(
                `${at}.criterion: причины критерия «${criterion}» уже заданы — одна запись на критерий`,
            );
        }
        if (criterion !== null) seen.add(criterion);
        const checkpoints = parseCauseCheckpoints(
            item.checkpoints,
            `${at}.checkpoints`,
            criterion,
            types,
            configs,
            errors,
        );
        causes.push({ criterion: criterion ?? '', checkpoints });
    });
    return causes.length > 0 ? causes : undefined;
}
