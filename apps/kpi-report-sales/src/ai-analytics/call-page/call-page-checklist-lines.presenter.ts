/**
 * Строки значения «Чек-лист ХВОСТ» / «Чек-лист 5К» со своей окраской
 * (решение владельца: каждый пункт — своим цветом, а не весь блок цветом
 * итога). Пункты и их результат разбирает библиотека (parseChecklistLines),
 * здесь — только окраска. Пункты не распознаны — пустой список: страница
 * показывает значение целиком, как раньше. Чистые функции.
 */
import {
    parseFiveKAnalysisLines,
    parseHvostAnalysisLines,
    type ChecklistLine,
    type ChecklistLineResult,
} from '@lib/call-lib/call-report/checklist-text';
import type { CALL_PAGE_FACT_LABELS, CallPageTone } from './call-page.const';
import type { CallPageFactLineDto } from './dto/call-page-fact.dto';

/** Чек-лист страницы звонка — ключ его подписи в CALL_PAGE_FACT_LABELS. */
export type CallPageChecklistKind = Extract<
    keyof typeof CALL_PAGE_FACT_LABELS,
    'hvost' | 'fiveK'
>;

const CHECKLIST_PARSERS: Readonly<
    Record<CallPageChecklistKind, (text: string | null) => ChecklistLine[]>
> = {
    hvost: parseHvostAnalysisLines,
    fiveK: parseFiveKAnalysisLines,
};

/** Окраска пункта по результату; null — своей нет, окраска итога блока. */
const RESULT_TONES: Readonly<Record<ChecklistLineResult, CallPageTone | null>> =
    {
        done: 'good',
        missed: 'bad',
        partial: 'warn',
        unrated: 'neutral',
        none: null,
    };

/**
 * Строки чек-листа: первая — итог блока (head) окраской блока, дальше
 * пункты разбора по их результату; строка вывода и текст без своего
 * результата — окраской блока.
 */
export function checklistFactLines(
    kind: CallPageChecklistKind,
    head: string,
    blockTone: CallPageTone,
    analysis: string | null,
): CallPageFactLineDto[] {
    const lines = CHECKLIST_PARSERS[kind](analysis);
    if (lines.length === 0) return [];
    return [
        { text: head, tone: blockTone },
        ...lines.map(line => ({
            text: line.text,
            tone: RESULT_TONES[line.result] ?? blockTone,
        })),
    ];
}
