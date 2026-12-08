import {
    CHECKLIST_BULLET_PREFIX,
    CHECKLIST_NULL_MARK_BULLET,
    CHECKLIST_NUMBER_PREFIX,
    type ChecklistMarkResult,
} from './checklist-lines.const';
import {
    CHECKLIST_LEAD_FILLER,
    CHECKLIST_LEAD_MARK,
    checklistMarkResult,
    normalizeChecklistLine,
} from './checklist-lines.patterns';

/**
 * Начало строки разбора чек-листа: текст для сравнения без номера, маркера
 * списка и отметки перед названием. Общее для разбора строки
 * (checklist-lines.parse) и для разрезания строки с несколькими пунктами
 * (checklist-lines.split). Чистая функция.
 */
export interface ChecklistLineStart {
    /** Текст для сравнения после номера, маркера списка и отметки. */
    readonly rest: string;
    /** Номер пункта «1. », «2) », «3 — »; номера нет — null. */
    readonly number: number | null;
    /** «— КОЛЛЕГИ»: тире перед названием у текста, собранного кодом. */
    readonly nullMark: boolean;
    readonly mark: ChecklistMarkResult | null;
}

export function checklistLineStart(line: string): ChecklistLineStart {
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
        number: numbered === null ? null : Number.parseInt(numbered[0], 10),
        nullMark: bullet !== null && CHECKLIST_NULL_MARK_BULLET.test(bullet[0]),
        mark: lead === null ? null : checklistMarkResult(lead[0]),
    };
}
