/**
 * Строки значения «Чек-лист ХВОСТ» / «Чек-лист 5К» со своей окраской
 * (решение владельца: каждый пункт — своим цветом, а не весь блок цветом
 * итога). Строки и пункты разбирает библиотека (parseChecklistLines), здесь —
 * только окраска. Пункты не распознаны — пустой список: страница показывает
 * значение целиком, как раньше. Чистые функции.
 */
import {
    parseFiveKAnalysisLines,
    parseHvostAnalysisLines,
    type ChecklistLine,
    type ChecklistLineResult,
} from '@lib/call-lib/call-report/checklist-text';
import {
    CALL_PAGE_CHECKLIST_HEADS,
    type CALL_PAGE_FACT_LABELS,
    type CallPageTone,
} from './call-page.const';
import type {
    CallPageAnalysisView,
    CallPageChecklistMarksView,
} from './call-page.types';
import type { CallPageFactLineDto } from './dto/call-page-fact.dto';

/** Чек-лист страницы звонка — ключ его подписи в CALL_PAGE_FACT_LABELS. */
export type CallPageChecklistKind = Extract<
    keyof typeof CALL_PAGE_FACT_LABELS,
    'hvost' | 'fiveK'
>;

/** Чек-лист из разбора: итог, текст разбора и ответы по пунктам. */
export interface CallPageChecklistBlock {
    readonly done: boolean | null;
    readonly analysis: string | null;
    readonly marks: CallPageChecklistMarksView | null;
}

export function callPageChecklistBlock(
    kind: CallPageChecklistKind,
    view: CallPageAnalysisView,
): CallPageChecklistBlock {
    return kind === 'hvost'
        ? {
              done: view.hvostDone,
              analysis: view.hvostAnalysis,
              marks: view.hvostSteps,
          }
        : {
              done: view.fiveKDone,
              analysis: view.fiveKAnalysis,
              marks: view.fiveKItems,
          };
}

/** Итог чек-листа: подпись и окраска. */
export interface CallPageChecklistHead {
    readonly label: string;
    readonly tone: CallPageTone;
}

/**
 * Итог блока: выполнен — good, не выполнен — bad, итога нет (не оценён:
 * обрыв связи) — neutral.
 */
export function callPageChecklistHead(
    done: boolean | null,
): CallPageChecklistHead {
    if (done === null) {
        return { label: CALL_PAGE_CHECKLIST_HEADS.unrated, tone: 'neutral' };
    }
    return done
        ? { label: CALL_PAGE_CHECKLIST_HEADS.done, tone: 'good' }
        : { label: CALL_PAGE_CHECKLIST_HEADS.missed, tone: 'bad' };
}

const CHECKLIST_PARSERS: Readonly<
    Record<CallPageChecklistKind, (text: string | null) => ChecklistLine[]>
> = {
    hvost: parseHvostAnalysisLines,
    fiveK: parseFiveKAnalysisLines,
};

/** Окраска пункта по тексту разбора (ответов по пунктам нет). */
const RESULT_TONES: Readonly<Record<ChecklistLineResult, CallPageTone>> = {
    done: 'good',
    missed: 'bad',
    partial: 'warn',
    unrated: 'neutral',
    unknown: 'neutral',
};

/** Окраска пункта по ответу: true — хорошо, false — плохо, нет — нейтрально. */
const markTone = (mark: boolean | null | undefined): CallPageTone =>
    mark === true ? 'good' : mark === false ? 'bad' : 'neutral';

/**
 * Окраска строки: строка вывода — окраской блока; пункт — по ответу на его
 * блок, когда ответы по пунктам есть (отметки и слова текста тогда не
 * учитываются), иначе по тексту; прочий текст — нейтрально.
 */
function lineTone(
    line: ChecklistLine,
    blockTone: CallPageTone,
    marks: CallPageChecklistMarksView | null,
): CallPageTone {
    if (line.kind === 'summary') return blockTone;
    if (line.kind === 'other') return 'neutral';
    if (marks === null) return RESULT_TONES[line.result];
    return markTone(line.key === null ? null : marks[line.key]);
}

/**
 * Строки чек-листа: первая — итог блока (head) окраской блока, дальше
 * строки разбора как в тексте, каждая своей окраской (lineTone). Блок не
 * оценён — строка вывода нейтральная, как и шапка.
 */
export function checklistFactLines(
    kind: CallPageChecklistKind,
    head: Readonly<{ text: string; tone: CallPageTone }>,
    block: CallPageChecklistBlock,
): CallPageFactLineDto[] {
    const lines = CHECKLIST_PARSERS[kind](block.analysis);
    if (lines.length === 0) return [];
    return [
        { text: head.text, tone: head.tone },
        ...lines.map(line => ({
            text: line.text,
            tone: lineTone(line, head.tone, block.marks),
        })),
    ];
}
