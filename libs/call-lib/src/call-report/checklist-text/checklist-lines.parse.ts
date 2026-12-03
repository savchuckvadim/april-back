import {
    CHECKLIST_BULLET_PREFIX,
    CHECKLIST_CONNECTION_LOST,
    CHECKLIST_LONE_ANSWER,
    CHECKLIST_MISSED_START,
    CHECKLIST_NULL_MARK_BULLET,
    CHECKLIST_NUMBER_PREFIX,
    CHECKLIST_PARTIAL_START,
    CHECKLIST_SUMMARY_START,
    CHECKLIST_UNRATED_START,
    type ChecklistLineKind,
    type ChecklistLineResult,
    type ChecklistMarkResult,
} from './checklist-lines.const';
import {
    CHECKLIST_LEAD_FILLER,
    CHECKLIST_LEAD_MARK,
    CHECKLIST_VALUE_SEPARATOR,
    checklistLabelOf,
    checklistLinePatterns,
    checklistMarkResult,
    checklistTrailMark,
    normalizeChecklistLine,
    type ChecklistLinePatterns,
} from './checklist-lines.patterns';
import {
    FIVE_K_TEXT_BLOCKS,
    HVOST_TEXT_BLOCKS,
    type ChecklistTextBlock,
} from './checklist-text-blocks.const';

/**
 * Текст разбора чек-листа («Хвост», «5К») по строкам: вид строки, блок
 * анкеты и результат пункта по тексту — чтобы окрасить каждый пункт своим
 * цветом, а не весь блок цветом итога. Каждая строка текста — своя строка
 * ответа, к соседним не приклеивается.
 *
 * Пункт — строка с названием блока анкеты («КЛИЕНТ — …», «**КОЛЛЕГИ**: …»),
 * с номером («1. …», «2) …», «3 — …») или с отметкой в начале («✓ КЛИЕНТ»).
 * Строка вывода — «ИТОГ», «Итого», «Итоговая оценка», «Вывод», «Общий
 * вывод», «Резюме» в начале; проверяется после пункта: «5. ВЫВОД НА
 * РЕШЕНИЕ — ✓ …» — пункт. Остальное — прочий текст.
 *
 * Результат пункта по тексту, по порядку: «не дошли», «неприменимо», «не
 * оценивалось» в начале значения без отметки или с обрывом связи — не
 * оценивался; отметка ✓ / ✗ в начале значения (отметка в конце строки — если
 * значение не начинается с «не выяснено», «не дошли» и близких); одно
 * слово «да» / «нет»; пустое значение после разделителя — не выполнен («—
 * КОЛЛЕГИ» текста кода — не оценивался, одно название без разделителя — по
 * тексту не понять); «не выяснено» и близкие — не выполнен; «частично» —
 * частично; иначе — по тексту не понять (unknown). Одно название блока без
 * отметки и слов — ещё не «выполнен».
 *
 * Ни одного пункта — пустой список: страница рисует блок по-старому.
 * Исключений не бросает.
 */

// Наружу из словарей — только виды и результаты строк; выражения — внутренние.
export {
    CHECKLIST_LINE_KINDS,
    CHECKLIST_LINE_RESULTS,
    type ChecklistLineKind,
    type ChecklistLineResult,
    type ChecklistMarkResult,
} from './checklist-lines.const';

/** Строка разбора чек-листа. */
export interface ChecklistLine {
    /** Строка как в разборе, без пробелов по краям. */
    readonly text: string;
    readonly kind: ChecklistLineKind;
    /** Ключ блока анкеты (как в hvostSteps / fiveKItems); не распознан — null. */
    readonly key: string | null;
    /** Результат пункта по тексту; у строки вывода и прочих — unknown. */
    readonly result: ChecklistLineResult;
    /**
     * Явный вердикт текста: отметка ✓ / ✗, одно «да» / «нет», «не выяснено»
     * и близкие. Нет (пустое значение, «не дошли», «частично», прочий
     * текст) — null.
     */
    readonly verdict: ChecklistMarkResult | null;
}

/** Результат пункта по тексту и явный ли он. */
type ItemResult = Pick<ChecklistLine, 'result' | 'verdict'>;

const explicit = (verdict: ChecklistMarkResult): ItemResult => ({
    result: verdict,
    verdict,
});

const implicit = (result: ChecklistLineResult): ItemResult => ({
    result,
    verdict: null,
});

/** Начало строки: без номера, маркера списка и отметки перед названием. */
interface LineStart {
    readonly rest: string;
    readonly numbered: boolean;
    /** «— КОЛЛЕГИ»: тире перед названием у текста, собранного кодом. */
    readonly nullMark: boolean;
    readonly mark: ChecklistMarkResult | null;
}

function lineStartOf(line: string): LineStart {
    let rest = normalizeChecklistLine(line);
    // Номер и маркер списка — в любом порядке: «1. — …», «- 1. …».
    let numbered = CHECKLIST_NUMBER_PREFIX.exec(rest);
    if (numbered !== null) rest = rest.slice(numbered[0].length);
    const bullet = CHECKLIST_BULLET_PREFIX.exec(rest);
    if (bullet !== null) rest = rest.slice(bullet[0].length);
    if (numbered === null) {
        numbered = CHECKLIST_NUMBER_PREFIX.exec(rest);
        if (numbered !== null) rest = rest.slice(numbered[0].length);
    }
    const lead = CHECKLIST_LEAD_MARK.exec(rest);
    if (lead !== null) {
        rest = rest.slice(lead[0].length).replace(CHECKLIST_LEAD_FILLER, '');
    }
    return {
        rest,
        numbered: numbered !== null,
        nullMark: bullet !== null && CHECKLIST_NULL_MARK_BULLET.test(bullet[0]),
        mark: lead === null ? null : checklistMarkResult(lead[0]),
    };
}

/** Значение пункта без разделителей в начале; отметка в начале — отдельно. */
function valueOf(text: string): {
    readonly value: string;
    readonly mark: ChecklistMarkResult | null;
} {
    const trimmed = text.replace(CHECKLIST_LEAD_FILLER, '');
    const mark = CHECKLIST_LEAD_MARK.exec(trimmed);
    if (mark === null) return { value: trimmed.trim(), mark: null };
    return {
        value: trimmed
            .slice(mark[0].length)
            .replace(CHECKLIST_LEAD_FILLER, '')
            .trim(),
        mark: checklistMarkResult(mark[0]),
    };
}

/** Текст после первого разделителя; разделителя нет — весь текст. */
function afterSeparator(text: string): string {
    const separator = CHECKLIST_VALUE_SEPARATOR.exec(text);
    return separator === null
        ? text
        : text.slice(separator.index + separator[0].length);
}

function resultOf(
    value: string,
    mark: ChecklistMarkResult | null,
    empty: ChecklistLineResult,
): ItemResult {
    const unrated = CHECKLIST_UNRATED_START.test(value);
    if (unrated && (mark === null || CHECKLIST_CONNECTION_LOST.test(value))) {
        return implicit('unrated');
    }
    if (mark !== null) return explicit(mark);
    const answer = CHECKLIST_LONE_ANSWER.exec(value);
    if (answer !== null)
        return explicit(answer[1] === 'да' ? 'done' : 'missed');
    if (value === '') return implicit(empty);
    if (CHECKLIST_MISSED_START.test(value)) return explicit('missed');
    if (CHECKLIST_PARTIAL_START.test(value)) return implicit('partial');
    return implicit('unknown');
}

/**
 * Отметка в конце строки — только если значение не начинается с «не
 * выяснено», «не дошли» и близких: «не выяснено, кто работает; бухгалтер ✓»
 * — не выполнен.
 */
function trailMarkOf(value: string): ChecklistMarkResult | null {
    const negated =
        CHECKLIST_MISSED_START.test(value) ||
        CHECKLIST_UNRATED_START.test(value);
    return negated ? null : checklistTrailMark(value);
}

/**
 * Результат пустого значения: пункт без названия — не понять; «— КОЛЛЕГИ»
 * текста кода — не оценивался; одно название без разделителя («**КЛИЕНТ**»,
 * значение строкой ниже) — не понять; после разделителя («КОЛЛЕГИ —») — не
 * выполнен.
 */
function emptyResultOf(
    labeled: boolean,
    start: LineStart,
    tail: string,
): ChecklistLineResult {
    if (!labeled) return 'unknown';
    if (start.nullMark) return 'unrated';
    return tail.trim() === '' ? 'unknown' : 'missed';
}

const lineWithout = (text: string, kind: ChecklistLineKind): ChecklistLine => ({
    text,
    kind,
    key: null,
    ...implicit('unknown'),
});

function lineOf(text: string, patterns: ChecklistLinePatterns): ChecklistLine {
    const start = lineStartOf(text);
    const label = checklistLabelOf(start.rest, patterns);
    if (label === null && !start.numbered && start.mark === null) {
        const summary = CHECKLIST_SUMMARY_START.test(start.rest);
        return lineWithout(text, summary ? 'summary' : 'other');
    }
    const tail =
        label === null
            ? afterSeparator(start.rest)
            : start.rest.slice(label.length);
    const { value, mark } = valueOf(tail);
    // Несколько пунктов в одной строке — по одному пункту не окрасить.
    if (patterns.innerLabel?.test(value)) return lineWithout(text, 'other');
    return {
        text,
        kind: 'item',
        key: label?.key ?? null,
        ...resultOf(
            value,
            start.mark ?? mark ?? trailMarkOf(value),
            emptyResultOf(label !== null, start, tail),
        ),
    };
}

/** Строки текста разбора чек-листа по блокам анкеты; пунктов нет — []. */
export function parseChecklistLines(
    text: string | null | undefined,
    blocks: readonly ChecklistTextBlock[],
): ChecklistLine[] {
    if (typeof text !== 'string') return [];
    try {
        const patterns = checklistLinePatterns(blocks);
        const lines = text
            .split(/\r?\n/u)
            .map(line => line.trim())
            .filter(line => line !== '')
            .map(line => lineOf(line, patterns));
        return lines.some(line => line.kind === 'item') ? lines : [];
    } catch {
        return [];
    }
}

/** Строки разбора «Хвоста» (hvostAnalysis). */
export const parseHvostAnalysisLines = (
    text: string | null | undefined,
): ChecklistLine[] => parseChecklistLines(text, HVOST_TEXT_BLOCKS);

/** Строки разбора «5К» (fiveKAnalysis). */
export const parseFiveKAnalysisLines = (
    text: string | null | undefined,
): ChecklistLine[] => parseChecklistLines(text, FIVE_K_TEXT_BLOCKS);
