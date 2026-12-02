/**
 * Цепочка записей одного разговора по времени звонков.
 *
 * Записи менеджера связаны, если вторая началась не позже окна после конца
 * первой (и не раньше допуска на наложение). Окно зависит от сущности CRM:
 * - соседняя запись ТОЙ ЖЕ сущности — по окну `windowSec` (как всегда);
 * - запись ДРУГОЙ сущности — только если той же сущности связанного соседа
 *   нет, и по короткому окну `otherEntityWindowSec` (менеджер перезвонил из
 *   другой карточки).
 * Цепочка растёт от записи-якоря назад и вперёд, пока есть связанный сосед.
 * Решает ли модель, что связанные записи — один разговор, сервис проверяет
 * потом по тексту.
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
    /** Сущность CRM звонка одной строкой («deal:9001»). */
    entity: string;
}

export interface ConversationChainOptions {
    /** Самая длинная пауза между записями одной сущности CRM, секунд. */
    windowSec: number;
    /** Записей в разговоре не больше. */
    maxRecords: number;
    /**
     * Самая длинная пауза между записями разных сущностей CRM, секунд;
     * null — записи разных сущностей не связываются.
     */
    otherEntityWindowSec: number | null;
}

/** В какую сторону по времени ищем соседа: назад (-1) или вперёд (1). */
type Direction = -1 | 1;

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

/** Связаны ли две записи по окну (earlier — раньше, later — позже). */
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

/** Ближайшая по порядку запись в сторону `direction`, подходящая под `match`. */
function nearestIndex(
    timed: readonly ConversationCandidate[],
    index: number,
    direction: Direction,
    match: (candidate: ConversationCandidate) => boolean,
): number | null {
    for (
        let next = index + direction;
        next >= 0 && next < timed.length;
        next += direction
    ) {
        if (match(timed[next])) return next;
    }

    return null;
}

/**
 * Сосед записи `index` в цепочке в сторону `direction`: ближайшая запись
 * той же сущности, если она связана по окну; иначе — ближайшая запись другой
 * сущности, если она связана по короткому окну. Нет — null.
 */
function neighbourIndex(
    timed: readonly ConversationCandidate[],
    index: number,
    direction: Direction,
    options: ConversationChainOptions,
): number | null {
    const current = timed[index];
    const linked = (other: number, windowSec: number): boolean =>
        direction > 0
            ? isLinked(current, timed[other], windowSec)
            : isLinked(timed[other], current, windowSec);
    const same = nearestIndex(
        timed,
        index,
        direction,
        item => item.entity === current.entity,
    );
    if (same !== null && linked(same, options.windowSec)) return same;
    if (options.otherEntityWindowSec === null) return null;
    const other = nearestIndex(
        timed,
        index,
        direction,
        item => item.entity !== current.entity,
    );

    return other !== null && linked(other, options.otherEntityWindowSec)
        ? other
        : null;
}

/** Номера (в `timed`) связанных записей от якоря в сторону `direction`, по удалению. */
function linkedIndexes(
    timed: readonly ConversationCandidate[],
    anchorIndex: number,
    direction: Direction,
    options: ConversationChainOptions,
): number[] {
    const indexes: number[] = [];
    let next = neighbourIndex(timed, anchorIndex, direction, options);
    while (next !== null) {
        indexes.push(next);
        next = neighbourIndex(timed, next, direction, options);
    }

    return indexes;
}

/**
 * Цепочка записей, в которую входит запись `anchorId`, по порядку времени.
 * - Якоря среди кандидатов нет — пустой массив; у якоря нет даты — цепочка
 *   из одного якоря. Кандидаты без даты в цепочку не входят.
 * - Цепочка длиннее `maxRecords` — это не разговор. Если её удлинили записи
 *   других сущностей, берётся цепочка только по своей сущности (как без
 *   ослабленного ключа); и она длиннее — цепочка из одного якоря (вызывающий
 *   запишет это в журнал).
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

    const chain = [
        ...linkedIndexes(timed, anchorIndex, -1, options).reverse(),
        anchorIndex,
        ...linkedIndexes(timed, anchorIndex, 1, options),
    ].map(index => timed[index]);
    if (chain.length <= options.maxRecords) return chain;

    return options.otherEntityWindowSec === null
        ? [anchor]
        : buildConversationChain(anchorId, candidates, {
              ...options,
              otherEntityWindowSec: null,
          });
}
