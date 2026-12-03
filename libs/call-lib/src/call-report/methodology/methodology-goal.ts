import { isVerdictUnknown } from './methodology-checkpoints';
import {
    GOAL_CAUSE_FAIL_PREFIX,
    GOAL_CRITERION_FAIL_PREFIX,
    type MethodologyGoal,
    type MethodologyGoalCauseOutcome,
    type MethodologyGoalFailure,
    type MethodologyGoalLevel,
    type MethodologyGoalLevelOutcome,
    type MethodologyGoalOutcome,
} from './methodology-goal.types';
import type { CheckpointResult } from './methodology-result.types';
import {
    checkpointKindOf,
    checkpointSubjectOf,
    type Methodology,
    type MethodologyCheckpoint,
} from './methodology.types';

/**
 * Блок цели методики по готовым статусам пунктов (03.12.2026): уровни цели,
 * достигнутый уровень и главный прокол с причинами. Считается после всех
 * пунктов, включая правила; модель ничего нового не спрашивают. «Вердикт
 * неизвестен» — общий признак расчёта (isVerdictUnknown). Чистые функции.
 */

/** Цель для типа звонка; у типа её нет — null. */
export function goalOfType(
    methodology: Pick<Methodology, 'goals'>,
    callType: string | null,
): MethodologyGoal | null {
    if (callType === null) return null;
    return (
        methodology.goals?.find(goal =>
            (goal.types as readonly string[]).includes(callType),
        ) ?? null
    );
}

/**
 * Критерии уровня по его пункту: у правила — пункты условий
 * checkpoint_done в порядке условий (повтор пункта — один критерий), у
 * модельного пункта — он сам.
 */
export function goalLevelCriteria(
    checkpoint: Pick<MethodologyCheckpoint, 'code' | 'rule'>,
): string[] {
    if (checkpoint.rule === undefined) return [checkpoint.code];
    const codes = checkpoint.rule
        .filter(condition => condition.op === 'checkpoint_done')
        .map(condition => condition.checkpoint)
        .filter((code): code is string => code !== undefined);
    return [...new Set(codes)];
}

/** Что расчёту известно о пунктах: конфиг и итог по коду. */
interface GoalContext {
    configs: ReadonlyMap<string, MethodologyCheckpoint>;
    results: ReadonlyMap<string, CheckpointResult>;
    /** Причины по коду критерия. */
    causes: ReadonlyMap<string, readonly string[]>;
}

/**
 * Критерий: «выполнен» при известном вердикте — да; «пропущен» при
 * известном вердикте — нет; всё остальное — не определить (null): вердикт
 * неизвестен, «не применимо» (обрыв связи, неизвестные факты правила),
 * итога пункта нет. За то, что оценить не удалось, менеджера не винят:
 * такой критерий главным проколом не бывает.
 */
function criterionMet(result: CheckpointResult | undefined): boolean | null {
    if (result === undefined || isVerdictUnknown(result)) return null;
    if (result.status === 'done') return true;
    return result.status === 'missed' ? false : null;
}

/** Уровень: есть невыполненный — нет; иначе есть неизвестный — null; иначе да. */
function levelAchieved(criteria: readonly (boolean | null)[]): boolean | null {
    if (criteria.includes(false)) return false;
    return criteria.includes(null) ? null : true;
}

function levelOutcomeOf(
    level: MethodologyGoalLevel,
    context: GoalContext,
): MethodologyGoalLevelOutcome {
    const own = context.configs.get(level.checkpoint);
    const codes = goalLevelCriteria(own ?? { code: level.checkpoint });
    const criteria = codes.map(code => ({
        checkpoint: code,
        met: criterionMet(context.results.get(code)),
    }));
    return {
        code: level.code,
        title: level.title,
        ...(level.text !== undefined ? { text: level.text } : {}),
        achieved: levelAchieved(criteria.map(criterion => criterion.met)),
        criteria,
        met: criteria.filter(criterion => criterion.met === true).length,
        total: criteria.length,
    };
}

/**
 * Причина сработала («провалена») при известном вердикте: проверка —
 * пропущена, ошибка — допущена.
 */
function causeFailed(
    config: MethodologyCheckpoint,
    result: CheckpointResult | undefined,
): boolean {
    if (result === undefined || isVerdictUnknown(result)) return false;
    return checkpointKindOf(config) === 'error'
        ? result.status === 'done'
        : result.status === 'missed';
}

/** Текст причины: у ошибки — название, у проверки — `fail` или «Не сделано: …». */
function causeText(config: MethodologyCheckpoint): string {
    if (checkpointKindOf(config) === 'error') return config.title;
    return config.fail ?? `${GOAL_CAUSE_FAIL_PREFIX}${config.title}`;
}

/** Текст прокола критерия: `fail` или «Не выполнено: …». */
function criterionText(code: string, context: GoalContext): string {
    const config = context.configs.get(code);
    if (config === undefined) return `${GOAL_CRITERION_FAIL_PREFIX}${code}`;
    return config.fail ?? `${GOAL_CRITERION_FAIL_PREFIX}${config.title}`;
}

/** Невыполненный критерий как кандидат в главный прокол. */
interface FailureCandidate {
    criterion: string;
    causes: MethodologyGoalCauseOutcome[];
    /** Критерий о менеджере без записи в causes — сам ошибка менеджера. */
    ownError: boolean;
}

function candidateOf(
    criterion: string,
    context: GoalContext,
): FailureCandidate {
    const listed = context.causes.get(criterion);
    const causes: MethodologyGoalCauseOutcome[] = [];
    for (const code of listed ?? []) {
        const config = context.configs.get(code);
        if (config === undefined) continue;
        if (!causeFailed(config, context.results.get(code))) continue;
        causes.push({ checkpoint: code, text: causeText(config) });
    }
    const config = context.configs.get(criterion);
    const aboutManager =
        config === undefined || checkpointSubjectOf(config) !== 'client';
    return {
        criterion,
        causes,
        ownError: aboutManager && listed === undefined,
    };
}

/**
 * Главный прокол: старший уровень достигнут — нет; целевой уровень —
 * младший недостигнутый; среди его невыполненных критериев по порядку —
 * первый со сработавшими причинами или собственной ошибкой менеджера,
 * иначе первый невыполненный («обстоятельства клиента»).
 */
function mainFailureOf(
    levels: readonly MethodologyGoalLevelOutcome[],
    context: GoalContext,
): MethodologyGoalFailure | null {
    if (levels[0]?.achieved === true) return null;
    const target = [...levels]
        .reverse()
        .find(level => level.achieved === false);
    if (target === undefined) return null;
    const candidates = target.criteria
        .filter(criterion => criterion.met === false)
        .map(criterion => candidateOf(criterion.checkpoint, context));
    const chosen =
        candidates.find(
            candidate => candidate.causes.length > 0 || candidate.ownError,
        ) ?? candidates[0];
    if (chosen === undefined) return null;
    return {
        level: target.code,
        criterion: chosen.criterion,
        text: criterionText(chosen.criterion, context),
        causes: chosen.causes,
        circumstances: chosen.causes.length === 0 && !chosen.ownError,
    };
}

/**
 * Блок цели для типа звонка по итогам пунктов (после правил кода); у типа
 * цели нет — null.
 */
export function evaluateMethodologyGoal(
    methodology: Pick<Methodology, 'goals' | 'checkpoints'>,
    callType: string | null,
    results: readonly CheckpointResult[],
): MethodologyGoalOutcome | null {
    const goal = goalOfType(methodology, callType);
    if (goal === null) return null;
    const context: GoalContext = {
        configs: new Map(
            methodology.checkpoints.map(checkpoint => [
                checkpoint.code,
                checkpoint,
            ]),
        ),
        results: new Map(results.map(result => [result.code, result])),
        causes: new Map(
            (goal.causes ?? []).map(item => [item.criterion, item.checkpoints]),
        ),
    };
    const levels = goal.levels.map(level => levelOutcomeOf(level, context));
    return {
        title: goal.title,
        achieved: levels.find(level => level.achieved === true)?.code ?? null,
        levels,
        mainFailure: mainFailureOf(levels, context),
    };
}
