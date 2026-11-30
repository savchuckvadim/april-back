/**
 * Цепочка записей одного разговора по времени звонков.
 *
 * Соседние по времени записи связаны, если вторая началась не позже окна
 * после конца первой (и не раньше допуска на наложение). Цепочка растёт от
 * записи-якоря назад и вперёд, пока есть связанный сосед. Решает ли модель,
 * что связанные записи — один разговор, сервис проверяет потом по тексту.
 *
 * Чистая функция: без DI, Bitrix и Prisma.
 */
import { conversationGapSec, conversationTimeMs } from '@lib/call-lib';
import { CONVERSATION_OVERLAP_TOLERANCE_SEC } from './conversation.const';

/** Запись-кандидат: что нужно знать о звонке, чтобы поставить его в цепочку. */
export interface ConversationCandidate {
    transcriptionId: number;
    /** Когда звонок начался; null — неизвестно. */
    startedAt: Date | null;
    /** Длительность по телефонии, секунд; null считается нулём. */
    durationSec: number | null;
}

export interface ConversationChainOptions {
    /** Самая длинная пауза между записями, секунд. */
    windowSec: number;
    /** Записей в разговоре не больше. */
    maxRecords: number;
}

/** Длительность для расчёта конца записи: нет или не положительная — 0. */
const durationOf = (candidate: ConversationCandidate): number =>
    candidate.durationSec !== null &&
    Number.isFinite(candidate.durationSec) &&
    candidate.durationSec > 0
        ? candidate.durationSec
        : 0;

/** Раньше — по времени начала, при равном времени — по номеру записи. */
const byTimeThenId = (
    left: ConversationCandidate,
    right: ConversationCandidate,
): number =>
    (conversationTimeMs(left.startedAt) ?? 0) -
        (conversationTimeMs(right.startedAt) ?? 0) ||
    left.transcriptionId - right.transcriptionId;

/** Связаны ли две соседние записи (earlier — раньше, later — позже). */
function isLinked(
    earlier: ConversationCandidate,
    later: ConversationCandidate,
    windowSec: number,
): boolean {
    const gapSec = conversationGapSec(
        earlier.startedAt,
        durationOf(earlier),
        later.startedAt,
    );

    return (
        gapSec !== null &&
        gapSec <= windowSec &&
        gapSec >= -CONVERSATION_OVERLAP_TOLERANCE_SEC
    );
}

/** Кандидаты с датой, без повторов по номеру, по порядку времени. */
function orderedTimed(
    candidates: readonly ConversationCandidate[],
): ConversationCandidate[] {
    const unique = new Map<number, ConversationCandidate>();
    for (const candidate of candidates) {
        if (
            conversationTimeMs(candidate.startedAt) !== null &&
            !unique.has(candidate.transcriptionId)
        ) {
            unique.set(candidate.transcriptionId, candidate);
        }
    }

    return [...unique.values()].sort(byTimeThenId);
}

/**
 * Цепочка записей, в которую входит запись `anchorId`, по порядку времени.
 * - Якоря среди кандидатов нет — пустой массив; у якоря нет даты — цепочка
 *   из одного якоря. Кандидаты без даты в цепочку не входят.
 * - Цепочка длиннее `maxRecords` — это не разговор: цепочка из одного якоря
 *   (вызывающий запишет это в журнал).
 */
export function buildConversationChain(
    anchorId: number,
    candidates: readonly ConversationCandidate[],
    options: ConversationChainOptions,
): ConversationCandidate[] {
    const anchor = candidates.find(item => item.transcriptionId === anchorId);
    if (anchor === undefined) return [];
    const timed = orderedTimed(candidates);
    const anchorIndex = timed.findIndex(
        item => item.transcriptionId === anchorId,
    );
    if (anchorIndex === -1) return [anchor];

    let from = anchorIndex;
    while (
        from > 0 &&
        isLinked(timed[from - 1], timed[from], options.windowSec)
    ) {
        from -= 1;
    }
    let to = anchorIndex;
    while (
        to < timed.length - 1 &&
        isLinked(timed[to], timed[to + 1], options.windowSec)
    ) {
        to += 1;
    }
    const chain = timed.slice(from, to + 1);

    return chain.length > options.maxRecords ? [anchor] : chain;
}
