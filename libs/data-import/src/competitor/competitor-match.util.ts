import {
    PBX_CONCURENTS_DICTIONARY,
    PBX_CONCURENT_BRAND_CODES,
    PbxConcurentBrandCode,
    PbxConcurentDictionaryEntry,
} from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';
import { cleanText, compactText } from '../shared/text.util';

/** Итог сопоставления текста клиента со словарём конкурентов. */
export interface CompetitorMatch {
    /** Исходный текст ячейки. */
    raw: string;
    /** Item-код поля «Конкуренты»; не узнали — 'other' («Другое»). */
    brand: PbxConcurentBrandCode;
    /** Комплект: «Главбух», «Максимум»; нет — null. */
    kit: string | null;
    recognized: boolean;
}

interface Candidate {
    entry: PbxConcurentDictionaryEntry;
    /** Сколько слов съел префикс: побеждает самый длинный. */
    consumed: number;
    kit: string | null;
}

/**
 * Хвостовые числа отбрасываем: в выгрузках клиентов к системе приписана
 * сумма — «Система Главбух 106171,8».
 */
const TRAILING_NUMBER = /[\s\d.,]+(руб\.?|р\.?|₽)?$/i;
const QUOTES = /["'«»„“”`]/g;

/**
 * Текст клиента → бренд + комплект.
 *
 * Порядок: точное написание бренда → бренд-префикс + комплект (самый
 * длинный префикс, только по границе слова — «Консалтинг» не «конс») →
 * общий префикс («Система …») только с известным комплектом → комплект
 * без бренда («Главбух»). Иначе — «Другое», recognized: false.
 */
export function matchCompetitor(
    raw: string,
    dictionary: readonly PbxConcurentDictionaryEntry[] = PBX_CONCURENTS_DICTIONARY,
): CompetitorMatch {
    const original = cleanText(raw);
    const words = splitWords(original);
    const full = compactText(words.join(''));
    const result = (brand: PbxConcurentBrandCode, kit: string | null) => ({
        raw: original,
        brand,
        kit,
        recognized: true,
    });

    if (full) {
        const exact = dictionary.find(entry =>
            entry.synonyms.some(s => compactText(s) === full),
        );
        if (exact) return result(exact.brand, null);

        const best = bestPrefixCandidate(words, dictionary);
        if (best) return result(best.entry.brand, best.kit);

        const standalone = findStandaloneKit(full, dictionary);
        if (standalone) return result(standalone.entry.brand, standalone.kit);
    }
    return {
        raw: original,
        brand: PBX_CONCURENT_BRAND_CODES.other,
        kit: null,
        recognized: false,
    };
}

function splitWords(text: string): string[] {
    return text
        .replace(QUOTES, ' ')
        .replace(TRAILING_NUMBER, '')
        .split(/[\s\-–—]+/)
        .filter(word => compactText(word) || word.includes('+'));
}

function bestPrefixCandidate(
    words: readonly string[],
    dictionary: readonly PbxConcurentDictionaryEntry[],
): Candidate | null {
    let best: Candidate | null = null;
    for (const entry of dictionary) {
        const brandPrefixes = entry.prefixes.map(compactText);
        const kitOnlyPrefixes = entry.kitOnlyPrefixes.map(compactText);
        for (let i = 1; i < words.length; i++) {
            const head = compactText(words.slice(0, i).join(''));
            const tail = words.slice(i);
            const isBrand = brandPrefixes.includes(head);
            const isKitOnly = kitOnlyPrefixes.includes(head);
            if (!isBrand && !isKitOnly) continue;

            const kit = findLeadingKit(entry, tail);
            const freeKit = isBrand && entry.freeKit ? tail.join(' ') : null;
            if (!kit && !freeKit) continue;
            if (!best || i > best.consumed) {
                best = { entry, consumed: i, kit: kit ?? capitalize(freeKit) };
            }
        }
    }
    return best;
}

/**
 * Комплект по началу хвоста: «Главбух Плюс», «Главбух, версия ПРО»,
 * «Главбух". Вип-версия. Простая неисключительная лицензия…» — всё
 * «Главбух». Сначала весь хвост (прежнее точное совпадение), потом всё
 * короче — по границам слов, а не символов.
 */
function findLeadingKit(
    entry: PbxConcurentDictionaryEntry,
    tail: readonly string[],
): string | null {
    for (let size = tail.length; size >= 1; size--) {
        const kit = findKit(entry, compactText(tail.slice(0, size).join('')));
        if (kit) return kit;
    }
    return null;
}

function findKit(
    entry: PbxConcurentDictionaryEntry,
    compact: string,
): string | null {
    if (!compact) return null;
    const kit = entry.kits.find(item =>
        item.synonyms.some(s => compactText(s) === compact),
    );
    return kit?.name ?? null;
}

function findStandaloneKit(
    full: string,
    dictionary: readonly PbxConcurentDictionaryEntry[],
): Candidate | null {
    for (const entry of dictionary) {
        if (!entry.standaloneKits) continue;
        const kit = findKit(entry, full);
        if (kit) return { entry, consumed: 0, kit };
    }
    return null;
}

function capitalize(text: string | null): string | null {
    const value = cleanText(text);
    return value ? value[0].toUpperCase() + value.slice(1) : null;
}
