/**
 * Цепочка записей одного разговора по времени звонков.
 *
 * Две записи связаны, если вторая началась не позже окна после конца первой
 * (и не раньше допуска на наложение). Построение не зависит от того, с какой
 * записи начали: кандидаты целиком раскладываются на цепочки, и якорь
 * получает ту, в которой лежит.
 * 1. Цепочки своей сущности CRM: записи одной сущности подряд по времени,
 *    связанные по окну `windowSec` (записи других сущностей между ними не
 *    мешают) — ровно как до перезвона из другой карточки.
 * 2. Окно разных сущностей задано — соседние по времени начала цепочки
 *    разных сущностей сцепляются, если вторая началась не позже
 *    `otherEntityWindowSec` после конца первой. Цепочка, внутри которой по
 *    времени лежит чужая, с ней не сцепляется.
 * 3. Сцепка длиннее предела — у каждой записи остаётся цепочка своей
 *    сущности; и она длиннее — запись разбирается одна.
 * Решает ли модель, что связанные записи — один разговор, сервис проверяет
 * потом по тексту.
 *
 * Чистые функции: без DI, Bitrix и Prisma.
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
     * null — записи разных сущностей не сцепляются.
     */
    otherEntityWindowSec: number | null;
}

/** Цепочка якоря. */
export interface ConversationChain {
    /** Записи цепочки по времени (с записями других сущностей, если окно задано). */
    records: ConversationCandidate[];
    /** Только цепочка своей сущности якоря. */
    ownRecords: ConversationCandidate[];
    /**
     * Цепочка своей сущности длиннее предела — сколько в ней записей (это не
     * разговор, якорь разбирается один); иначе null.
     */
    overlongLength: number | null;
}

type Segment = ConversationCandidate[];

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

/**
 * Цепочки своей сущности по порядку их начала: запись продолжает цепочку
 * своей сущности, если связана с её последней записью, иначе начинает новую.
 */
function ownSegments(
    timed: readonly ConversationCandidate[],
    windowSec: number,
): Segment[] {
    const segments: Segment[] = [];
    const open = new Map<string, Segment>();
    for (const candidate of timed) {
        const current = open.get(candidate.entity);
        if (
            current &&
            isLinked(current[current.length - 1], candidate, windowSec)
        ) {
            current.push(candidate);
            continue;
        }
        const segment = [candidate];
        segments.push(segment);
        open.set(candidate.entity, segment);
    }

    return segments;
}

/** Сцепляется ли цепочка `next` с предыдущей по началу цепочкой `previous`. */
function joins(previous: Segment, next: Segment, windowSec: number): boolean {
    return (
        previous[0].entity !== next[0].entity &&
        isLinked(previous[previous.length - 1], next[0], windowSec)
    );
}

/** Сцепки: подряд идущие цепочки разных сущностей, сцепленные коротким окном. */
function joinedRuns(
    segments: readonly Segment[],
    windowSec: number,
): Segment[][] {
    const runs: Segment[][] = [];
    for (const segment of segments) {
        const run = runs[runs.length - 1];
        if (run && joins(run[run.length - 1], segment, windowSec)) {
            run.push(segment);
        } else {
            runs.push([segment]);
        }
    }

    return runs;
}

/** Цепочка якоря: своя сущность, сцепка (если окно задано и в пределе), пределы. */
export function planConversationChain(
    anchorId: number,
    candidates: readonly ConversationCandidate[],
    options: ConversationChainOptions,
): ConversationChain {
    const anchor = candidates.find(item => item.transcriptionId === anchorId);
    if (anchor === undefined) {
        return { records: [], ownRecords: [], overlongLength: null };
    }
    const segments = ownSegments(orderedTimed(candidates), options.windowSec);
    const own = segments.find(segment => segment.includes(anchor));
    // У якоря нет даты — в цепочки он не попал.
    if (own === undefined) {
        return {
            records: [anchor],
            ownRecords: [anchor],
            overlongLength: null,
        };
    }
    if (own.length > options.maxRecords) {
        return {
            records: [anchor],
            ownRecords: [anchor],
            overlongLength: own.length,
        };
    }
    const run =
        options.otherEntityWindowSec === null
            ? [own]
            : (joinedRuns(segments, options.otherEntityWindowSec).find(item =>
                  item.includes(own),
              ) ?? [own]);
    const joined = run.flat();

    return {
        records: joined.length > options.maxRecords ? own : joined,
        ownRecords: own,
        overlongLength: null,
    };
}

/** Записи цепочки якоря по времени (см. planConversationChain). */
export function buildConversationChain(
    anchorId: number,
    candidates: readonly ConversationCandidate[],
    options: ConversationChainOptions,
): ConversationCandidate[] {
    return planConversationChain(anchorId, candidates, options).records;
}
