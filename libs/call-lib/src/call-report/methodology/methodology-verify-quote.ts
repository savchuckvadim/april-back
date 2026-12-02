import {
    isDistinctQuoteWords,
    isNoEvidenceQuote,
    locateQuote,
    quoteFragmentsOf,
    quoteNeedlesOf,
    wordsOf,
    type TranscriptAnchorIndex,
} from '../transcript-anchor';

/**
 * Есть ли цитата пункта в расшифровке и где она (проверка вердиктов
 * методики, правки ревью 02.12.2026) — отдельно от поиска места, которым
 * ставится время пункта (locateQuote не меняется):
 *
 * - с цитаты снимаются пометки, которые модель копирует из расшифровки:
 *   «[мм:сс]», «Менеджер:», «Клиент:» (в начале и внутри);
 * - место нашёл locateQuote — цитата есть; её места — все дословные
 *   вхождения цитаты (или первого фрагмента с вхождениями);
 * - нет места — дословное вхождение при любой длине («Да, давайте»): одно —
 *   оно и есть место, несколько — цитата есть, но одного места нет;
 * - цитата из одних коротких частей через пропуск («Да, конечно … Хорошо»)
 *   — есть, если дословно нашлась каждая часть (без одного места), иначе
 *   судить нельзя;
 * - различимая цитата не нашлась — её нет; короткая — судить нельзя.
 *
 * Чистые функции.
 */

/** Как нашлась цитата пункта. */
export type CheckpointQuoteFinding =
    | { kind: 'missing' }
    | { kind: 'unchecked' }
    | {
          kind: 'unplaced';
          /** Дословные места цитаты; у цитаты из частей — пусто. */
          occurrences: number[][];
      }
    | {
          kind: 'placed';
          quote: string;
          /** Место для показа модели (как у locateQuote). */
          place: number[];
          /** Все места цитаты (или её найденного фрагмента). */
          occurrences: number[][];
      };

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

/** Реплики слов совпадения по возрастанию, без повторов. */
function positionsOfSpan(
    index: TranscriptAnchorIndex,
    start: number,
    length: number,
): number[] {
    return [...new Set(index.owners.slice(start, start + length))];
}

/** Все дословные места слов: реплики каждого совпадения. */
function occurrencesOfWords(
    index: TranscriptAnchorIndex,
    words: readonly string[],
): number[][] {
    return exactQuoteStarts(index.words, words).map(start =>
        positionsOfSpan(index, start, words.length),
    );
}

/**
 * Все места, где звучит цитата: дословно целиком, иначе — первый по
 * порядку поиска locateQuote фрагмент с дословными вхождениями. Нет
 * ни одного — пусто (место нашлось нестрогим поиском).
 */
function occurrencesOfQuote(
    index: TranscriptAnchorIndex,
    quote: string,
): number[][] {
    for (const needle of [quote, ...quoteNeedlesOf(quote)]) {
        const found = occurrencesOfWords(index, wordsOf(needle));
        if (found.length > 0) return found;
    }
    return [];
}

/**
 * Цитата из одних коротких частей через пропуск или тире: все части
 * нашлись дословно — есть, но без одного места; хоть одна нет — не
 * проверить. Частей одна или есть различимая — null (решает общий путь).
 */
function findShortParts(
    index: TranscriptAnchorIndex,
    quote: string,
): CheckpointQuoteFinding | null {
    const parts = quoteFragmentsOf(quote);
    if (parts.length < 2 || parts.some(isDistinctQuoteWords)) return null;
    return parts.every(part => occurrencesOfWords(index, part).length > 0)
        ? { kind: 'unplaced', occurrences: [] }
        : { kind: 'unchecked' };
}

/** Есть ли цитата и где она: дословно, поиском места или нигде. */
export function findCheckpointQuote(
    index: TranscriptAnchorIndex,
    raw: string | null,
): CheckpointQuoteFinding {
    const quote = raw === null ? '' : quoteWithoutMarks(raw);
    const words = wordsOf(quote);
    if (words.length === 0 || isNoEvidenceQuote(quote, words)) {
        return { kind: 'missing' };
    }
    const location = locateQuote(index, quote);
    const occurrences = occurrencesOfQuote(index, quote);
    if (location !== null) {
        return {
            kind: 'placed',
            quote,
            place: location.positions,
            occurrences:
                occurrences.length > 0 ? occurrences : [location.positions],
        };
    }
    // Нестрогий поиск места не нашёл (короткая цитата): одно дословное
    // место — оно; несколько — цитата есть, но одного места нет.
    if (occurrences.length === 1) {
        return { kind: 'placed', quote, place: occurrences[0], occurrences };
    }
    if (occurrences.length > 1) return { kind: 'unplaced', occurrences };
    const parts = findShortParts(index, quote);
    if (parts !== null) return parts;
    return isDistinctQuoteWords(words)
        ? { kind: 'missing' }
        : { kind: 'unchecked' };
}
