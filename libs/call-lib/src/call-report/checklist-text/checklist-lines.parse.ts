import {
    CHECKLIST_BULLET_PREFIX,
    CHECKLIST_DASH_BULLET,
    CHECKLIST_MISSED_START,
    CHECKLIST_NUMBER_PREFIX,
    CHECKLIST_PARTIAL_START,
    CHECKLIST_SUMMARY_START,
    CHECKLIST_UNRATED_START,
    type ChecklistLineResult,
    type ChecklistMarkResult,
} from './checklist-lines.const';
import {
    CHECKLIST_LEAD_FILLER,
    CHECKLIST_LEAD_MARK,
    CHECKLIST_VALUE_SEPARATOR,
    checklistLinePatterns,
    checklistMarkResult,
    normalizeChecklistLine,
    type ChecklistLinePatterns,
} from './checklist-lines.patterns';
import {
    FIVE_K_TEXT_BLOCKS,
    HVOST_TEXT_BLOCKS,
    type ChecklistTextBlock,
} from './checklist-text-blocks.const';

/**
 * Текст разбора чек-листа («Хвост», «5К») по пунктам с результатом — чтобы
 * окрасить каждый пункт своим цветом, а не весь блок цветом итога.
 *
 * Новый пункт начинает строка с номером («1. …»), с названием блока анкеты
 * («КЛИЕНТ — …», «Клиент: …»), с отметкой в начале («✓ КЛИЕНТ») или сразу
 * после первого разделителя («Вопросы ценности — ✗ …»), а также строка
 * вывода («ИТОГ: …»). Остальные строки — продолжение предыдущего пункта.
 *
 * Результат пункта: «не дошли», «неприменимо», «не оценивалось» в начале
 * значения — не оценивался (даже при ✗); иначе отметка ✓ / ✗; без отметки —
 * пустое значение или «не выяснено» — не выполнен, «частично» — частично,
 * содержательное значение после названия блока — выполнен. «— КОЛЛЕГИ» без
 * значения (текст, собранный кодом) — не оценивался. Строка вывода, текст
 * до первого пункта, пункт без названия блока и без отметки, строка с
 * несколькими пунктами сразу — без своего результата (none).
 *
 * Ни одного пункта со своим результатом — пустой список: страница рисует
 * блок по-старому. Исключений не бросает.
 */

// Наружу из словарей — только результаты строк; выражения — внутренние.
export {
    CHECKLIST_LINE_RESULTS,
    type ChecklistLineResult,
} from './checklist-lines.const';

/** Строка разбора чек-листа с результатом. */
export interface ChecklistLine {
    /** Текст пункта как в разборе; продолжение — через перенос строки. */
    readonly text: string;
    readonly result: ChecklistLineResult;
}

/** Начало пункта: отметка, значение и как пункт назван. */
interface ItemHead {
    readonly mark: ChecklistMarkResult | null;
    readonly value: string;
    readonly labeled: boolean;
    readonly dashBullet: boolean;
}

/** Пункт в сборке; pending — ждёт значения со следующей строки. */
interface Draft {
    readonly lines: string[];
    result: ChecklistLineResult;
    pending: ItemHead | null;
}

/** Значение без разделителей в начале; отметка в начале — отдельно. */
function valueHead(text: string): Pick<ItemHead, 'mark' | 'value'> {
    const trimmed = text.replace(CHECKLIST_LEAD_FILLER, '');
    const mark = CHECKLIST_LEAD_MARK.exec(trimmed);
    if (mark === null) return { mark: null, value: trimmed.trim() };
    return {
        mark: checklistMarkResult(mark[0]),
        value: trimmed
            .slice(mark[0].length)
            .replace(CHECKLIST_LEAD_FILLER, '')
            .trim(),
    };
}

/** Текст после первого разделителя; разделителя нет — весь текст. */
function afterSeparator(text: string): string {
    const separator = CHECKLIST_VALUE_SEPARATOR.exec(text);
    return separator === null
        ? text
        : text.slice(separator.index + separator[0].length);
}

function resultOf(head: ItemHead): ChecklistLineResult {
    if (CHECKLIST_UNRATED_START.test(head.value)) return 'unrated';
    if (head.mark !== null) return head.mark;
    if (head.value === '') {
        if (!head.labeled) return 'none';
        return head.dashBullet ? 'unrated' : 'missed';
    }
    if (CHECKLIST_MISSED_START.test(head.value)) return 'missed';
    if (CHECKLIST_PARTIAL_START.test(head.value)) return 'partial';
    return head.labeled ? 'done' : 'none';
}

/** Строка начинает пункт — его начало; продолжение предыдущего — null. */
function itemHeadOf(
    line: string,
    patterns: ChecklistLinePatterns,
): ItemHead | 'summary' | null {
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
    if (CHECKLIST_SUMMARY_START.test(rest)) return 'summary';
    const lead = CHECKLIST_LEAD_MARK.exec(rest);
    if (lead !== null) {
        rest = rest.slice(lead[0].length).replace(CHECKLIST_LEAD_FILLER, '');
    }
    const label = patterns.label?.exec(rest) ?? null;
    const head = valueHead(
        label === null ? afterSeparator(rest) : rest.slice(label[0].length),
    );
    const mark = lead === null ? head.mark : checklistMarkResult(lead[0]);
    if (numbered === null && label === null && mark === null) return null;
    return {
        mark,
        value: head.value,
        labeled: label !== null,
        dashBullet: bullet !== null && CHECKLIST_DASH_BULLET.test(bullet[0]),
    };
}

const ownless = (line: string): Draft => ({
    lines: [line],
    result: 'none',
    pending: null,
});

function draftOf(line: string, patterns: ChecklistLinePatterns): Draft | null {
    const head = itemHeadOf(line, patterns);
    if (head === null) return null;
    // Строка вывода и несколько пунктов в одной строке — окраска итога.
    if (head === 'summary' || patterns.innerLabel?.test(head.value)) {
        return ownless(line);
    }
    const waits = head.labeled && head.mark === null && head.value === '';
    return {
        lines: [line],
        result: resultOf(head),
        pending: waits ? head : null,
    };
}

/** Продолжение пункта; у названия без значения оно и есть значение. */
function continueDraft(draft: Draft, line: string): void {
    draft.lines.push(line);
    if (draft.pending === null) return;
    const next = valueHead(normalizeChecklistLine(line));
    draft.result = resultOf({ ...draft.pending, ...next });
    draft.pending = null;
}

/** Пункты текста разбора чек-листа по блокам анкеты; не распознано — []. */
export function parseChecklistLines(
    text: string | null | undefined,
    blocks: readonly ChecklistTextBlock[],
): ChecklistLine[] {
    if (typeof text !== 'string') return [];
    try {
        const patterns = checklistLinePatterns(blocks);
        const drafts: Draft[] = [];
        for (const raw of text.split(/\r?\n/u)) {
            const line = raw.trim();
            if (line === '') continue;
            const draft = draftOf(line, patterns);
            const last: Draft | undefined = drafts[drafts.length - 1];
            if (draft === null && last !== undefined) {
                continueDraft(last, line);
            } else {
                drafts.push(draft ?? ownless(line));
            }
        }
        if (drafts.every(draft => draft.result === 'none')) return [];
        return drafts.map(draft => ({
            text: draft.lines.join('\n'),
            result: draft.result,
        }));
    } catch {
        return [];
    }
}

/** Пункты разбора «Хвоста» (hvostAnalysis). */
export const parseHvostAnalysisLines = (
    text: string | null | undefined,
): ChecklistLine[] => parseChecklistLines(text, HVOST_TEXT_BLOCKS);

/** Пункты разбора «5К» (fiveKAnalysis). */
export const parseFiveKAnalysisLines = (
    text: string | null | undefined,
): ChecklistLine[] => parseChecklistLines(text, FIVE_K_TEXT_BLOCKS);
