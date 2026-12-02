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
import type {
    CheckpointResult,
    MethodologyPassRaw,
} from './methodology-result.types';
import {
    CHECKPOINT_KIND_DEFAULT,
    CHECKPOINT_SUBJECT_DEFAULT,
    checkpointGroupOf,
    checkpointKindOf,
    checkpointSubjectOf,
    checkpointsForType,
    type CheckpointStatus,
    type Methodology,
    type MethodologyCheckpoint,
    type MethodologyCondition,
} from './methodology.types';
import {
    orderedDisputeReasons,
    type CheckpointDisputes,
} from './methodology-verify.types';

/**
 * Пункты методики по разбору: ответы модели и правила кода. Вынесено из
 * methodology-evaluate по лимиту файла. Чистые функции.
 */

/** Текст без пробелов по краям; пусто — null. */
export const cleanText = (value: string | null | undefined): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/**
 * Вид пункта и чьи слова — в итог пункта, только когда они не по
 * умолчанию: итог прежних методик не меняется ни на поле.
 */
function kindFieldsOf(
    checkpoint: MethodologyCheckpoint,
): Pick<CheckpointResult, 'kind' | 'subject'> {
    const kind = checkpointKindOf(checkpoint);
    const subject = checkpointSubjectOf(checkpoint);
    return {
        ...(kind !== CHECKPOINT_KIND_DEFAULT ? { kind } : {}),
        ...(subject !== CHECKPOINT_SUBJECT_DEFAULT ? { subject } : {}),
    };
}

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
 * Статус ответа модели. Пункт, который модель не вернула, — «не применимо»:
 * менеджера нельзя штрафовать за сбой модели. Ошибка «была» без цитаты —
 * тоже «не применимо» (правка ревью 02.12.2026): обвинение без цитаты не
 * считается и не срезает оценку.
 */
function modelStatusOf(
    checkpoint: MethodologyCheckpoint,
    raw: MethodologyPassRaw['checkpoints'][number] | undefined,
    quote: string | null,
): CheckpointStatus {
    const status = raw?.status ?? 'not_applicable';
    return checkpointKindOf(checkpoint) === 'error' &&
        status === 'done' &&
        quote === null
        ? 'not_applicable'
        : status;
}

function fromModel(
    checkpoint: MethodologyCheckpoint,
    pass: MethodologyPassRaw | null,
    connectionLost: boolean,
): CheckpointResult {
    const raw = pass?.checkpoints.find(item => item.code === checkpoint.code);
    const quote = cleanText(raw?.quote);
    // Группа пункта не проверена (её запрос не удался) — не «не относится к
    // звонку», а «не проверено из-за сбоя».
    const unchecked =
        raw === undefined &&
        (pass?.groupsUnchecked ?? []).includes(checkpointGroupOf(checkpoint));
    return {
        code: checkpoint.code,
        title: checkpoint.title,
        // Винящий статус пункта о завершении разговора при обрыве связи не
        // засчитывается (у ошибки — «была», у проверки — «пропущен»).
        status: statusUnderConnectionLost(
            modelStatusOf(checkpoint, raw, quote),
            checkpoint.ending === true,
            connectionLost,
            checkpointKindOf(checkpoint),
        ),
        mandatory: checkpoint.mandatory,
        source: 'model',
        quote,
        // Секундам модели не верим (01.12.2026: [05:41] → 5, [11:33] → 1133):
        // время ставит код по цитате в расшифровке при приёме разбора
        // (placeCheckpointTimes, methodology-checkpoint-times).
        startSec: null,
        endSec: null,
        ...kindFieldsOf(checkpoint),
        ...(unchecked ? { unchecked: true as const } : {}),
    };
}

/**
 * Пометка «спорно» — только у «выполнен» с причинами проверки; без причин
 * пункт не меняется ни на поле.
 */
function withDispute(
    result: CheckpointResult,
    disputes: CheckpointDisputes | undefined,
): CheckpointResult {
    const reasons = orderedDisputeReasons(disputes?.[result.code] ?? []);
    if (result.status !== 'done' || reasons.length === 0) return result;
    return { ...result, disputed: true, disputeReasons: reasons };
}

/**
 * Вердикт пункта неизвестен: спорный «выполнен» (проверка вердиктов),
 * пункт не проверен из-за сбоя запроса группы или правило не оценено из-за
 * спорного пункта. Такой пункт не штрафует и не засчитывается (правки
 * ревью 02.12.2026): условия на нём не выполняются — ни checkpoint_done, ни
 * checkpoint_missed, ограничители по нему не срабатывают, а пункт-правило,
 * зависящий от него, — «не применимо» со своей пометкой.
 */
export const isVerdictUnknown = (
    result: Pick<
        CheckpointResult,
        'disputed' | 'unchecked' | 'dependsOnDisputed'
    >,
): boolean =>
    result.disputed === true ||
    result.unchecked === true ||
    result.dependsOnDisputed === true;

/**
 * Правило от пункта с неизвестным вердиктом: от непроверенного из-за сбоя
 * — «не применимо» и «не проверено»; от спорного (или правила, не
 * оценённого из-за спорного) — «не применимо» и «не оценено из-за спорного
 * пункта». Сбой важнее спора. Иначе — как посчитало правило.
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
 * Пункты методики для типа звонка: сначала ответы модели, затем правила
 * кода (они могут ссылаться на статусы модельных пунктов). `disputes` —
 * спорные пункты проверки вердиктов. Правило, зависящее от пункта с
 * неизвестным вердиктом (спорный или не проверен), — «не применимо»; от
 * непроверенного из-за сбоя — ещё и «не проверено» само, от спорного —
 * «не оценено из-за спорного пункта» (dependsOnDisputed).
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
    const results = applicable
        .filter(checkpoint => checkpoint.rule === undefined)
        .map(checkpoint =>
            withDispute(fromModel(checkpoint, pass, connectionLost), disputes),
        );
    const statuses = conditionStatusesOf(results);
    const codesWhere = (flag: (result: CheckpointResult) => boolean) =>
        new Set(results.filter(flag).map(result => result.code));
    const unchecked = codesWhere(result => result.unchecked === true);
    const disputed = codesWhere(result => result.disputed === true);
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
