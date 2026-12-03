import {
    CHECKLIST_DONE_MARKS,
    CHECKLIST_MISSED_MARKS,
    type ChecklistMarkResult,
} from './checklist-lines.const';
import type { ChecklistTextBlock } from './checklist-text-blocks.const';

/**
 * Регулярные выражения разбора строк чек-листа, собранные из отметок и
 * подписей блоков анкеты. Сравнение — по тексту в нижнем регистре с «ё» →
 * «е» (normalizeChecklistLine); текст пункта в ответе остаётся исходным.
 */

/** Все отметки одним классом символов. */
const MARK_CHARS = [...CHECKLIST_DONE_MARKS, ...CHECKLIST_MISSED_MARKS].join(
    '',
);

/** Отметка в начале текста (у ✔️ и ✖️ бывает селектор начертания). */
export const CHECKLIST_LEAD_MARK = new RegExp(`^[${MARK_CHARS}]\\uFE0F?`, 'u');

/** Пробелы и знаки между названием, отметкой и значением. */
export const CHECKLIST_LEAD_FILLER = /^[\s—–\-:.,;]+/u;

/**
 * Первый разделитель названия и значения у пункта без названия блока:
 * « — », « – », « - », двоеточие или пробел перед отметкой.
 */
export const CHECKLIST_VALUE_SEPARATOR = new RegExp(
    `\\s[—–-]\\s|:|\\s(?=[${MARK_CHARS}])`,
    'u',
);

/** Текст для сравнения: нижний регистр, «ё» → «е». */
export const normalizeChecklistLine = (text: string): string =>
    text.toLowerCase().replace(/ё/gu, 'е');

/** Результат отметки по её символу. */
export function checklistMarkResult(mark: string): ChecklistMarkResult {
    const char = mark.charAt(0);
    return (CHECKLIST_DONE_MARKS as readonly string[]).includes(char)
        ? 'done'
        : 'missed';
}

const escapeRegExp = (text: string): string =>
    text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** Подписи блоков для выражения: слова через «\s+», длинные — первыми. */
function labelAlternatives(blocks: readonly ChecklistTextBlock[]): string {
    return blocks
        .map(block =>
            normalizeChecklistLine(block.label)
                .trim()
                .split(/\s+/u)
                .filter(word => word !== '')
                .map(escapeRegExp)
                .join('\\s+'),
        )
        .filter(label => label !== '')
        .sort((a, b) => b.length - a.length)
        .join('|');
}

/** Выражения одного чек-листа. */
export interface ChecklistLinePatterns {
    /**
     * Название блока в начале строки: «клиент —», «коллеги:», «конкуренты —»
     * (до двух букв окончания), «клиент (лпр) —», «клиент ✓», «клиент» в
     * конце строки. «Клиента интересуют…» названием не считается.
     */
    readonly label: RegExp | null;
    /**
     * Второй пункт в той же строке: «…; КОМПАНИЯ — …», «…; 2. ЧТО
     * ПРЕДЛОЖИЛИ — …». Такую строку по пункту не окрасить.
     */
    readonly innerLabel: RegExp | null;
}

export function checklistLinePatterns(
    blocks: readonly ChecklistTextBlock[],
): ChecklistLinePatterns {
    const labels = labelAlternatives(blocks);
    if (labels === '') return { label: null, innerLabel: null };
    const ending = '\\p{L}{0,2}';
    return {
        label: new RegExp(
            `^(?:${labels})${ending}(?:\\s*\\([^)]*\\))?` +
                `(?=\\s*(?:[—–\\-:${MARK_CHARS}]|$))`,
            'u',
        ),
        innerLabel: new RegExp(
            `[;.,]\\s*(?:\\d{1,2}\\s*[.)]\\s*)?(?:${labels})${ending}` +
                `(?=\\s*[—–\\-:])`,
            'u',
        ),
    };
}
