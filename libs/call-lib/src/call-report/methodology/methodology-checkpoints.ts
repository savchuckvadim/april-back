import { applyCheckpointApplicability } from './methodology-applicability';
import {
    evaluateAll,
    type MethodologyConditionContext,
    type MethodologyFacts,
    type MethodologyNorms,
} from './methodology-condition';
import {
    isConnectionLostFacts,
    ruleEndsCall,
    statusUnderConnectionLost,
} from './methodology-connection-lost';
import { applyCheckpointExclusions } from './methodology-exclusion';
import {
    answeredCodesOf,
    cleanText,
    kindFieldsOf,
    modelCheckpointResults,
} from './methodology-model-results';
import type {
    CheckpointResult,
    MethodologyPassRaw,
} from './methodology-result.types';
import {
    checkpointKindOf,
    checkpointsForType,
    type CheckpointStatus,
    type Methodology,
    type MethodologyCheckpoint,
    type MethodologyCondition,
} from './methodology.types';
import { isVerdictUnknown } from './methodology-verdict';
import type { CheckpointDisputes } from './methodology-verify.types';

/**
 * Пункты методики по разбору: ответы модели и правила кода. Вынесено из
 * methodology-evaluate по лимиту файла. Чистые функции. Пункты по ответу
 * модели — methodology-model-results, «вердикт неизвестен» —
 * methodology-verdict (имена остались и здесь).
 */
export { cleanText, isVerdictUnknown };

/** Правило применимо, когда все его факты, нормы и пункты известны. */
function ruleApplicable(
    rule: readonly MethodologyCondition[],
    context: MethodologyConditionContext,
): boolean {
    return rule.every(condition => {
        if (condition.checkpoint !== undefined) {
            return context.checkpoints?.[condition.checkpoint] !== undefined;
        }
        if (condition.field === undefined) return false;
        if (context.facts[condition.field] === undefined) return false;
        if (condition.op === 'above_norm' || condition.op === 'within_norm') {
            return typeof context.norms?.[condition.field] === 'number';
        }
        return true;
    });
}

/**
 * Правило от пункта с неизвестным вердиктом: от непроверенного из-за сбоя
 * — «не применимо» и «не проверено»; от спорного или неустойчивого (или
 * правила, не оценённого из-за них) — «не применимо» и «не оценено из-за
 * спорного пункта». Сбой важнее спора. Иначе — как посчитало правило.
 */
function ruleUnderUnknown(
    result: CheckpointResult,
    rule: readonly MethodologyCondition[],
    unchecked: ReadonlySet<string>,
    disputed: ReadonlySet<string>,
): CheckpointResult {
    const dependsOn = (codes: ReadonlySet<string>): boolean =>
        rule.some(
            condition =>
                condition.checkpoint !== undefined &&
                codes.has(condition.checkpoint),
        );
    if (dependsOn(unchecked)) {
        return {
            ...result,
            status: 'not_applicable',
            unchecked: true,
        };
    }
    if (dependsOn(disputed)) {
        return {
            ...result,
            status: 'not_applicable',
            dependsOnDisputed: true,
        };
    }
    return result;
}

/**
 * Статусы пунктов для условий (правила и ограничители): пункты с
 * неизвестным вердиктом в них не попадают — для условий их статуса нет.
 */
export function conditionStatusesOf(
    results: readonly CheckpointResult[],
): Record<string, CheckpointStatus> {
    return Object.fromEntries(
        results
            .filter(result => !isVerdictUnknown(result))
            .map(result => [result.code, result.status]),
    );
}

function fromRule(
    checkpoint: MethodologyCheckpoint,
    rule: readonly MethodologyCondition[],
    context: MethodologyConditionContext,
): CheckpointResult {
    const evaluated: CheckpointStatus = ruleApplicable(rule, context)
        ? evaluateAll(rule, context)
            ? 'done'
            : 'missed'
        : 'not_applicable';
    // Правило про конец разговора при обрыве связи не винит: проверка не
    // «пропущена», ошибка не «была».
    const status = statusUnderConnectionLost(
        evaluated,
        ruleEndsCall(checkpoint),
        isConnectionLostFacts(context.facts),
        checkpointKindOf(checkpoint),
    );
    return {
        code: checkpoint.code,
        title: checkpoint.title,
        status,
        mandatory: checkpoint.mandatory,
        source: 'rule',
        quote: null,
        startSec: null,
        endSec: null,
        ...kindFieldsOf(checkpoint),
    };
}

/**
 * Пункты методики для типа звонка: ответы модели (`disputes` — спорные
 * пункты проверки вердиктов), взаимоисключение (`excludedBy`), условия
 * применимости (`applicable`), затем правила кода (они могут ссылаться на
 * статусы модельных пунктов). Правило, зависящее от пункта с неизвестным
 * вердиктом (спорный, неустойчивый или не проверен), — «не применимо»; от
 * непроверенного из-за сбоя — ещё и «не проверено» само, от спорного или
 * неустойчивого — «не оценено из-за спорного пункта» (dependsOnDisputed).
 */
export function evaluateCheckpoints(
    methodology: Methodology,
    callType: string | null,
    pass: MethodologyPassRaw | null,
    facts: MethodologyFacts,
    norms: MethodologyNorms,
    disputes?: CheckpointDisputes,
): CheckpointResult[] {
    const applicable = checkpointsForType(methodology, callType);
    const connectionLost = isConnectionLostFacts(facts);
    const results = applyCheckpointApplicability(
        applicable,
        applyCheckpointExclusions(
            applicable,
            // Сверка с фактами разбора (facts_conflict) — здесь: факты уже
            // собраны, и через этот расчёт идут все пути методики.
            modelCheckpointResults(
                methodology,
                callType,
                pass,
                connectionLost,
                disputes,
                facts,
            ),
            connectionLost,
        ),
        { connectionLost, answered: answeredCodesOf(pass) },
    );
    const statuses = conditionStatusesOf(results);
    const codesWhere = (flag: (result: CheckpointResult) => boolean) =>
        new Set(results.filter(flag).map(result => result.code));
    const unchecked = codesWhere(result => result.unchecked === true);
    const disputed = codesWhere(
        result => result.disputed === true || result.unstable === true,
    );
    for (const checkpoint of applicable) {
        if (checkpoint.rule === undefined) continue;
        const result = ruleUnderUnknown(
            fromRule(checkpoint, checkpoint.rule, {
                facts,
                norms,
                checkpoints: statuses,
            }),
            checkpoint.rule,
            unchecked,
            disputed,
        );
        if (result.unchecked === true) unchecked.add(result.code);
        else if (result.dependsOnDisputed === true) disputed.add(result.code);
        else statuses[result.code] = result.status;
        results.push(result);
    }
    return results;
}
