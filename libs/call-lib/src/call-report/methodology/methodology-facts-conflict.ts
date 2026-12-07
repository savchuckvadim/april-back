import {
    evaluateCondition,
    type MethodologyFacts,
} from './methodology-condition';
import type { CheckpointResult } from './methodology-result.types';
import type {
    MethodologyCheckpoint,
    MethodologyCondition,
} from './methodology.types';
import {
    CHECKPOINT_DISPUTE_FACTS_CONFLICT,
    orderedDisputeReasons,
} from './methodology-verify.types';

/**
 * Сверка вердикта модели с фактами разбора (поле `facts` пункта,
 * methodology-facts.types): «пропущен» при выполненных `confirm` или
 * «выполнен» при выполненных `deny` — спорный пункт с причиной
 * facts_conflict («вердикт неизвестен»: не засчитывается и не штрафует).
 * Идёт в расчёте пунктов по ответу модели сразу после проверки цитат — там,
 * где факты разбора уже собраны (evaluateCheckpoints): все пути расчёта
 * методики проходят через него. Чистые функции.
 */

/**
 * Список условий сработал: непустой, у каждого условия факт известен
 * (поле есть в фактах) и условие выполнено. Неизвестный факт — список не
 * срабатывает, даже у `empty`.
 */
export function factsListHolds(
    conditions: readonly MethodologyCondition[] | undefined,
    facts: MethodologyFacts,
): boolean {
    if (conditions === undefined || conditions.length === 0) return false;
    return conditions.every(
        condition =>
            condition.field !== undefined &&
            facts[condition.field] !== undefined &&
            evaluateCondition(condition, { facts }),
    );
}

/** Вердикт пункта спорит с фактами: «пропущен» — confirm, «выполнен» — deny. */
export function contradictsFacts(
    checkpoint: Pick<MethodologyCheckpoint, 'facts'>,
    status: CheckpointResult['status'],
    facts: MethodologyFacts,
): boolean {
    const lists = checkpoint.facts;
    if (lists === undefined) return false;
    if (status === 'missed') return factsListHolds(lists.confirm, facts);
    if (status === 'done') return factsListHolds(lists.deny, facts);
    return false;
}

/**
 * Пункт с причиной facts_conflict, если вердикт спорит с фактами; иначе —
 * тот же объект. Прежние причины спора сохраняются, порядок — справочника.
 */
export function withFactsConflict(
    result: CheckpointResult,
    checkpoint: Pick<MethodologyCheckpoint, 'facts'>,
    facts: MethodologyFacts | undefined,
): CheckpointResult {
    if (facts === undefined) return result;
    if (!contradictsFacts(checkpoint, result.status, facts)) return result;
    return {
        ...result,
        disputed: true,
        disputeReasons: orderedDisputeReasons([
            ...(result.disputeReasons ?? []),
            CHECKPOINT_DISPUTE_FACTS_CONFLICT,
        ]),
    };
}
