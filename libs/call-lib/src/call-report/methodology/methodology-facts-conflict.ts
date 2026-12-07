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
    type CheckpointDisputeReason,
} from './methodology-verify.types';

/**
 * Сверка вердикта модели с фактами разбора (поле `facts` пункта,
 * methodology-facts.types): «пропущен» при выполненных `confirm` или
 * «выполнен» при выполненных `deny` — спорный пункт с причиной
 * facts_conflict («вердикт неизвестен»: не засчитывается и не штрафует).
 * Вторая сторона `confirm` (07.12.2026, garantservisvoronezh): «выполнен»,
 * спорный только потому, что цитата одна пункт не доказывает, при
 * выполненных `confirm` — спор снимается (withFactsConfirmation).
 * Идёт в расчёте пунктов по ответу модели сразу после проверки цитат — там,
 * где факты разбора уже собраны (evaluateCheckpoints): все пути расчёта
 * методики проходят через него. Чистые функции.
 */

/**
 * Причины спора, которые снимают факты разбора: только «цитата не доказывает
 * пункт» — договорённость складывается из нескольких реплик, одной цитатой
 * её не доказать. Цитата не найдена или слова не той стороны — ответу
 * модели верить нельзя, такой спор факты не снимают.
 */
export const CHECKPOINT_DISPUTES_LIFTED_BY_FACTS = [
    'quote_not_proving',
] as const satisfies readonly CheckpointDisputeReason[];

const liftedByFacts = (reason: CheckpointDisputeReason): boolean =>
    (CHECKPOINT_DISPUTES_LIFTED_BY_FACTS as readonly string[]).includes(reason);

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
 * Спор проверки цитат, снятый фактами: «выполнен», все причины спора — из
 * CHECKPOINT_DISPUTES_LIFTED_BY_FACTS, все условия `confirm` известны и
 * выполнены — пункт без `disputed` и `disputeReasons`, обычный «выполнен».
 * Иначе (нет `facts`, факт неизвестен, статус не «выполнен», среди причин
 * есть другая) — тот же объект.
 */
export function withFactsConfirmation(
    result: CheckpointResult,
    checkpoint: Pick<MethodologyCheckpoint, 'facts'>,
    facts: MethodologyFacts | undefined,
): CheckpointResult {
    if (facts === undefined || result.status !== 'done') return result;
    const reasons = result.disputeReasons ?? [];
    if (result.disputed !== true || reasons.length === 0) return result;
    if (!reasons.every(liftedByFacts)) return result;
    if (!factsListHolds(checkpoint.facts?.confirm, facts)) return result;
    const confirmed: CheckpointResult = { ...result };
    delete confirmed.disputed;
    delete confirmed.disputeReasons;
    return confirmed;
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
