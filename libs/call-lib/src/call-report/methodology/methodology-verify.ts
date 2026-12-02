import type { TranscriptSegment } from '../../transcription/types/transcript-segment.types';
import {
    QUOTE_MIN_CHARS,
    QUOTE_MIN_WORDS,
    evidenceIndexOf,
    isNoEvidenceQuote,
    locateQuote,
    wordsOf,
    type TranscriptAnchorIndex,
} from '../transcript-anchor';
import type { CheckpointResult } from './methodology-result.types';
import {
    checkpointSubjectOf,
    type CheckpointSubject,
    type Methodology,
    type MethodologyCheckpoint,
} from './methodology.types';
import {
    withDisputeReason,
    type CheckpointDisputeReason,
} from './methodology-verify.types';

/**
 * Проверка вердиктов методики кодом по расшифровке (`verify` конфига):
 * только пункты «выполнен» по ответу модели (правила кода не спорят), на
 * тех же репликах, что видела модель. С цитаты сначала снимаются пометки,
 * которые модель копирует из расшифровки: «[мм:сс]», «Менеджер:»,
 * «Клиент:» (в начале и внутри).
 *
 * Есть ли цитата (правка ревью 02.12.2026) — отдельно от поиска её места:
 * дословное вхождение слов цитаты в слова расшифровки считается «есть» при
 * любой длине («Да, давайте»); иначе — поиск места тем же поиском, что
 * ставит время пункта (locateQuote).
 *
 * - quote_not_found — пункт требует дословной цитаты (evidence: quote), у
 *   расшифровки есть реплики со временем, цитаты нет (или вместо неё
 *   заглушка), а различимая цитата не нашлась ни дословно, ни поиском.
 *   Короткая или неразличимая цитата без дословного вхождения — не
 *   «спорно», а «не проверено» (unchecked): судить по ней нельзя.
 * - wrong_speaker — пункт требует дословной цитаты, место цитаты найдено
 *   однозначно (поиском или единственным дословным вхождением), у его
 *   реплик одна известная сторона, и это не та, чьи слова нужны пункту
 *   (`subject`, по умолчанию менеджер). Сторона неизвестна (подписей нет
 *   или сняты) или реплики обеих сторон — вердикта нет. У пунктов-фактов
 *   цитата по возможности и может быть словами другой стороны — их так не
 *   проверяем.
 *
 * Пункты с найденным местом без спора уходят в проверку моделью
 * (`verify.quotes`); цитата есть, но место неоднозначно (несколько
 * дословных вхождений) — проверить моделью не с чем (unplaced). Чистые
 * функции.
 */

/** Пункт для проверки цитаты моделью: выполнен, место цитаты найдено, не спорный. */
export interface LocatedCheckpointQuote {
    code: string;
    quote: string;
    /** Позиции найденных реплик в сегментах по возрастанию. */
    positions: number[];
}

/** Итог проверки кодом. */
export interface CheckpointCodeCheck {
    /** Спорные пункты: код → причины. */
    disputes: Record<string, CheckpointDisputeReason[]>;
    /** Пункты с найденным местом цитаты без спора — по порядку итога. */
    located: LocatedCheckpointQuote[];
    /** Короткая или неразличимая цитата без дословного вхождения — не проверить. */
    unchecked: string[];
    /** Цитата есть дословно, но в нескольких местах — моделью проверить не с чем. */
    unplaced: string[];
}

/** Таймкод «[мм:сс]» и подпись говорящего — пометки расшифровки, не слова цитаты. */
const COPIED_MARKS =
    /\[\d{1,3}:\d{2}(?::\d{2})?\]|(?:^|\s)(?:менеджер|клиент)\s*:/giu;

/** Цитата без пометок расшифровки, которые модель скопировала. */
export function quoteWithoutMarks(quote: string): string {
    return quote.replace(COPIED_MARKS, ' ').replace(/\s+/g, ' ').trim();
}

/** Где слова цитаты идут в словах расшифровки подряд: начала совпадений. */
export function exactQuoteStarts(
    words: readonly string[],
    needle: readonly string[],
): number[] {
    if (needle.length === 0 || needle.length > words.length) return [];
    const starts: number[] = [];
    for (let from = 0; from + needle.length <= words.length; from += 1) {
        if (needle.every((word, offset) => words[from + offset] === word)) {
            starts.push(from);
        }
    }
    return starts;
}

/** Цитата различима: не короче QUOTE_MIN_WORDS слов и QUOTE_MIN_CHARS знаков. */
const isDistinct = (words: readonly string[]): boolean =>
    words.length >= QUOTE_MIN_WORDS &&
    words.join(' ').length >= QUOTE_MIN_CHARS;

/**
 * Чьи найденные реплики: одна известная сторона; есть неизвестная или
 * обе стороны — null.
 */
export function speakerOfPositions(
    segments: readonly TranscriptSegment[],
    positions: readonly number[],
): CheckpointSubject | null {
    const speakers = new Set(
        positions.map(position => segments[position]?.speaker ?? 'unknown'),
    );
    if (speakers.size !== 1) return null;
    const [speaker] = [...speakers];
    return speaker === 'manager' || speaker === 'client' ? speaker : null;
}

/** Как нашлась цитата пункта. */
type QuoteFinding =
    | { kind: 'missing' }
    | { kind: 'unchecked' }
    | { kind: 'unplaced' }
    | { kind: 'placed'; quote: string; positions: number[] };

/** Реплики слов совпадения по возрастанию, без повторов. */
function positionsOfSpan(
    index: TranscriptAnchorIndex,
    start: number,
    length: number,
): number[] {
    return [...new Set(index.owners.slice(start, start + length))];
}

/** Есть ли цитата и где она: дословно, поиском места или нигде. */
function findQuote(
    index: TranscriptAnchorIndex,
    raw: string | null,
): QuoteFinding {
    const quote = raw === null ? '' : quoteWithoutMarks(raw);
    const words = wordsOf(quote);
    if (words.length === 0 || isNoEvidenceQuote(quote, words)) {
        return { kind: 'missing' };
    }
    const location = locateQuote(index, quote);
    if (location !== null) {
        return { kind: 'placed', quote, positions: location.positions };
    }
    const starts = exactQuoteStarts(index.words, words);
    if (starts.length === 1) {
        return {
            kind: 'placed',
            quote,
            positions: positionsOfSpan(index, starts[0], words.length),
        };
    }
    if (starts.length > 1) return { kind: 'unplaced' };
    return isDistinct(words) ? { kind: 'missing' } : { kind: 'unchecked' };
}

/** Спорить можно только с «выполнен» по ответу модели. */
const isCheckable = (result: CheckpointResult): boolean =>
    result.status === 'done' && result.source === 'model';

/** Проверки кодом: цитата есть и сказана той стороной, чьи слова нужны. */
export function checkCheckpointQuotes(
    methodology: Pick<Methodology, 'checkpoints'>,
    results: readonly CheckpointResult[],
    segments: readonly TranscriptSegment[] | null | undefined,
): CheckpointCodeCheck {
    const check: CheckpointCodeCheck = {
        disputes: {},
        located: [],
        unchecked: [],
        unplaced: [],
    };
    const replies = segments ?? [];
    const index = evidenceIndexOf(replies);
    if (index === null) return check;
    const configs = new Map<string, MethodologyCheckpoint>(
        methodology.checkpoints.map(checkpoint => [
            checkpoint.code,
            checkpoint,
        ]),
    );
    for (const result of results.filter(isCheckable)) {
        const config = configs.get(result.code);
        if (config === undefined) continue;
        const byQuote = config.evidence === 'quote';
        const finding = findQuote(index, result.quote);
        if (finding.kind === 'missing' || finding.kind === 'unchecked') {
            if (!byQuote) continue;
            if (finding.kind === 'unchecked') check.unchecked.push(result.code);
            else {
                check.disputes = withDisputeReason(
                    check.disputes,
                    result.code,
                    'quote_not_found',
                );
            }
            continue;
        }
        if (finding.kind === 'unplaced') {
            check.unplaced.push(result.code);
            continue;
        }
        const speaker = byQuote
            ? speakerOfPositions(replies, finding.positions)
            : null;
        if (speaker !== null && speaker !== checkpointSubjectOf(config)) {
            check.disputes = withDisputeReason(
                check.disputes,
                result.code,
                'wrong_speaker',
            );
            continue;
        }
        check.located.push({
            code: result.code,
            quote: finding.quote,
            positions: finding.positions,
        });
    }
    return check;
}
