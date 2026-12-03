import {
    CHECKLIST_DONE_MARKS,
    CHECKLIST_LABEL_ALIASES,
    CHECKLIST_MISSED_MARKS,
    type ChecklistMarkResult,
} from './checklist-lines.const';
import type { ChecklistTextBlock } from './checklist-text-blocks.const';

/**
 * Регулярные выражения разбора строк чек-листа, собранные из отметок и
 * названий блоков анкеты. Сравнение — по тексту normalizeChecklistLine;
 * текст строки в ответе остаётся исходным.
 */

/** Все отметки одним классом символов. */
const MARK_CHARS = [...CHECKLIST_DONE_MARKS, ...CHECKLIST_MISSED_MARKS].join(
    '',
);

/** Отметка в начале текста (у ✔️ и ✖️ бывает селектор начертания). */
export const CHECKLIST_LEAD_MARK = new RegExp(`^[${MARK_CHARS}]\\uFE0F?`, 'u');

/** Отметка в конце значения: «… юрист ✓», «… ✗.». */
const TRAIL_MARK = new RegExp(`[${MARK_CHARS}]\\uFE0F?[.,;!)]{0,3}$`, 'u');

/** Пробелы и знаки между названием, отметкой и значением. */
export const CHECKLIST_LEAD_FILLER = /^[\s—\-:.,;]+/u;

/**
 * Первый разделитель названия и значения у пункта без названия блока:
 * « — » (любое тире), двоеточие или пробел перед отметкой.
 */
export const CHECKLIST_VALUE_SEPARATOR = new RegExp(
    `\\s—\\s|:|\\s(?=[${MARK_CHARS}])`,
    'u',
);

/**
 * Текст для сравнения: нижний регистр, «ё» → «е», без разметки
 * markdown («**», «__», «#» в начале), любое тире и минус — «—», дефис
 * с пробелами — тоже «—».
 */
export const normalizeChecklistLine = (text: string): string =>
    text
        .toLowerCase()
        .replace(/ё/gu, 'е')
        .replace(/\*\*|__/gu, '')
        .replace(/[‐-―−]/gu, '—')
        .replace(/\s-(?=\s)/gu, ' —')
        .replace(/^[\s#]+/u, '')
        .trim();

/** Результат отметки по её символу. */
export function checklistMarkResult(mark: string): ChecklistMarkResult {
    const char = mark.charAt(0);
    return (CHECKLIST_DONE_MARKS as readonly string[]).includes(char)
        ? 'done'
        : 'missed';
}

/** Отметка в конце значения; нет — null. */
export function checklistTrailMark(value: string): ChecklistMarkResult | null {
    const mark = TRAIL_MARK.exec(value.trimEnd());
    return mark === null ? null : checklistMarkResult(mark[0]);
}

const escapeRegExp = (text: string): string =>
    text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** Название для выражения: слова через «\s+». */
const labelSource = (label: string): string =>
    normalizeChecklistLine(label)
        .split(/\s+/u)
        .filter(word => word !== '')
        .map(escapeRegExp)
        .join('\\s+');

/** Названия блоков с ключами: подписи и другие названия, длинные — первыми. */
function labelAlternatives(
    blocks: readonly ChecklistTextBlock[],
): readonly { key: string; source: string }[] {
    return blocks
        .flatMap(block =>
            [block.label, ...(CHECKLIST_LABEL_ALIASES[block.key] ?? [])].map(
                label => ({ key: block.key, source: labelSource(label) }),
            ),
        )
        .filter(alternative => alternative.source !== '')
        .sort((a, b) => b.source.length - a.source.length);
}

/** Выражения одного чек-листа. */
export interface ChecklistLinePatterns {
    /**
     * Название блока в начале строки: «клиент —», «коллеги:», «конкуренты —»
     * (до двух букв окончания), «клиент (лпр) —», «клиент ✓», «клиент» в
     * конце строки. «Клиента интересуют…» названием не считается. Группа
     * совпадения N — название блока keys[N - 1].
     */
    readonly label: RegExp | null;
    readonly keys: readonly string[];
    /**
     * Второй пункт в той же строке: «…; КОМПАНИЯ — …», «…; 2. ЧТО
     * ПРЕДЛОЖИЛИ — …». Такую строку по пункту не окрасить.
     */
    readonly innerLabel: RegExp | null;
}

function buildPatterns(
    blocks: readonly ChecklistTextBlock[],
): ChecklistLinePatterns {
    const alternatives = labelAlternatives(blocks);
    if (alternatives.length === 0) {
        return { label: null, keys: [], innerLabel: null };
    }
    const sources = alternatives.map(alternative => alternative.source);
    const ending = '\\p{L}{0,2}';
    return {
        label: new RegExp(
            `^(?:${sources.map(source => `(${source})`).join('|')})` +
                `${ending}(?:\\s*\\([^)]*\\))?` +
                `(?=\\s*(?:[—\\-:${MARK_CHARS}]|$))`,
            'u',
        ),
        keys: alternatives.map(alternative => alternative.key),
        innerLabel: new RegExp(
            `[;.,]\\s*(?:\\d{1,2}\\s*[.)]\\s*)?(?:${sources.join('|')})` +
                `${ending}(?=\\s*[—\\-:])`,
            'u',
        ),
    };
}

/** Собранные выражения по набору блоков: собираются один раз. */
const PATTERNS_CACHE = new WeakMap<
    readonly ChecklistTextBlock[],
    ChecklistLinePatterns
>();

export function checklistLinePatterns(
    blocks: readonly ChecklistTextBlock[],
): ChecklistLinePatterns {
    const cached = PATTERNS_CACHE.get(blocks);
    if (cached !== undefined) return cached;
    const patterns = buildPatterns(blocks);
    PATTERNS_CACHE.set(blocks, patterns);
    return patterns;
}

/** Название блока в начале текста: ключ блока и длина названия. */
export function checklistLabelOf(
    text: string,
    patterns: ChecklistLinePatterns,
): { readonly key: string; readonly length: number } | null {
    const match = patterns.label?.exec(text) ?? null;
    if (match === null) return null;
    const group = match.findIndex(
        (part, index) => index > 0 && part !== undefined,
    );
    const key = patterns.keys[group - 1];
    return key === undefined ? null : { key, length: match[0].length };
}
