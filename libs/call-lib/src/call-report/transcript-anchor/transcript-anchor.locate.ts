import { isNoEvidenceQuote } from './transcript-anchor.place';
import type { TranscriptAnchorIndex } from './transcript-anchor.types';
import { positionsByQuote, wordsOf } from './transcript-anchor.util';

/**
 * Место цитаты в расшифровке только по тексту, без времени модели. Нужно
 * пунктам методики: модель путает секунды с метками «[мм:сс]» — цитата у
 * метки [05:41] приходила с 5 секундами, у [11:33] — с 1133 при звонке на
 * 725 секунд (01.12.2026), поэтому время пункта ставит код.
 *
 * Порядок поиска (каждый шаг — общим поиском страницы звонка positionsByQuote):
 * 1) цитата целиком: части между пропусками «…», «...», «[...]» — по
 *    порядку, длинная без точного совпадения — по началу и концу; шаг
 *    пропускается, если первая часть неразличима (см. ниже);
 * 2) первый различимый фрагмент цитаты — часть между пропусками и тире
 *    диалога « — » («вопрос — ответ»);
 * 3) всё более короткие начала этого фрагмента (QUOTE_PREFIX_CHARS): модель
 *    начинает цитату дословно, а дальше пересказывает.
 *
 * Различимый текст — не короче QUOTE_MIN_WORDS слов и QUOTE_MIN_CHARS знаков:
 * «да, конечно» звучит в любом разговоре. Совпадений несколько — самое
 * раннее. Цитата на стыке соседних реплик находится: слова расшифровки идут
 * подряд через границы реплик. Сравнение без регистра, знаков и «ё».
 *
 * Чистые функции.
 */

/** Различимый текст — не короче стольких знаков (слова через пробел, без знаков). */
export const QUOTE_MIN_CHARS = 12;
/** Различимый текст — не короче стольких слов. */
export const QUOTE_MIN_WORDS = 2;
/** Длины начала фрагмента, по которым ищем, знаков — от длинного к короткому. */
export const QUOTE_PREFIX_CHARS: readonly number[] = [45, 28, 16];

/** Пропуск в цитате: «…», «...», «[...]», «(…)». */
const ELLIPSIS = /[[(]?(?:…|\.{3,})[\])]?/;
/** Граница фрагментов цитаты: пропуск или тире диалога между пробелами. */
const FRAGMENT_BREAK = /[[(]?(?:…|\.{3,})[\])]?|\s[—–-]\s/;

/** Где прозвучала цитата: реплики и время от начала первой до конца последней. */
export interface QuoteLocation {
    /** Позиции реплик (в index.segments) по возрастанию. */
    positions: number[];
    startSec: number;
    endSec: number;
}

const isDistinct = (words: readonly string[]): boolean =>
    words.length >= QUOTE_MIN_WORDS &&
    words.join(' ').length >= QUOTE_MIN_CHARS;

/** Части текста между разделителями — словами; пустые отброшены. */
const partsOf = (quote: string, separator: RegExp): string[][] =>
    quote
        .split(separator)
        .map(wordsOf)
        .filter(part => part.length > 0);

/**
 * Начало фрагмента целыми словами, не длиннее chars знаков; совпадает с
 * фрагментом или неразличимо — null.
 */
function prefixOf(words: readonly string[], chars: number): string[] | null {
    const prefix: string[] = [];
    let length = -1;
    for (const word of words) {
        const next = length + 1 + word.length;
        if (next > chars) break;
        prefix.push(word);
        length = next;
    }
    return prefix.length < words.length && isDistinct(prefix) ? prefix : null;
}

/** Что искать по порядку: цитата целиком, первый различимый фрагмент, его начала. */
function needlesOf(quote: string): string[] {
    const needles: string[] = [];
    if (isDistinct(partsOf(quote, ELLIPSIS)[0] ?? [])) needles.push(quote);
    const fragment = partsOf(quote, FRAGMENT_BREAK).find(isDistinct);
    if (fragment !== undefined) {
        needles.push(fragment.join(' '));
        for (const chars of QUOTE_PREFIX_CHARS) {
            const prefix = prefixOf(fragment, chars);
            if (prefix !== null) needles.push(prefix.join(' '));
        }
    }
    // Одинаковые по словам строки второй раз не ищем.
    const unique = new Map<string, string>();
    for (const needle of needles) {
        const key = wordsOf(needle).join(' ');
        if (!unique.has(key)) unique.set(key, needle);
    }
    return [...unique.values()];
}

/**
 * Что ищет locateQuote, по порядку: цитата целиком, первый различимый
 * фрагмент, его начала. Нужно проверке вердиктов методики — найти ВСЕ
 * вхождения того, по чему нашлось место (locateQuote берёт самое раннее).
 */
export const quoteNeedlesOf = (quote: string): string[] => needlesOf(quote);

/** Фрагменты цитаты между пропусками и тире диалога — словами; пустые отброшены. */
export const quoteFragmentsOf = (quote: string): string[][] =>
    partsOf(quote, FRAGMENT_BREAK);

/** Различимый текст: не короче QUOTE_MIN_WORDS слов и QUOTE_MIN_CHARS знаков. */
export const isDistinctQuoteWords = (words: readonly string[]): boolean =>
    isDistinct(words);

/** Найденные реплики → время; у первой реплики нет времени — null. */
function locationOf(
    index: TranscriptAnchorIndex,
    positions: readonly number[],
): QuoteLocation | null {
    if (positions.length === 0) return null;
    const first = index.segments[positions[0]];
    const last = index.segments[positions[positions.length - 1]];
    if (first.startSec === null) return null;
    return {
        positions: [...positions],
        startSec: first.startSec,
        endSec: Math.max(first.startSec, last.endSec ?? first.startSec),
    };
}

/**
 * Место цитаты в расшифровке; пустая, короткая цитата и заглушка («нет»,
 * «не было») — null, не нашлась — null.
 */
export function locateQuote(
    index: TranscriptAnchorIndex,
    quote: string | null | undefined,
): QuoteLocation | null {
    const text = quote?.trim() ?? '';
    if (text === '') return null;
    const words = wordsOf(text);
    if (isNoEvidenceQuote(text, words) || !isDistinct(words)) return null;
    for (const needle of needlesOf(text)) {
        const location = locationOf(
            index,
            positionsByQuote(index, {
                quote: needle,
                startSec: null,
                endSec: null,
            }),
        );
        if (location !== null) return location;
    }
    return null;
}
