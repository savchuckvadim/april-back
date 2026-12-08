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
    type ChecklistMarkResult,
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

/**
 * Окраска пункта по ответу на его блок: true — хорошо, false — плохо, ответа
 * нет — нейтрально. Явный вердикт текста (отметка, «да» / «нет», «не
 * выяснено») прямо против ответа — нейтрально: зелёная строка с крестом
 * читается как ошибка страницы. Вердикта в тексте нет — по ответу.
 */
function answerTone(
    answer: boolean | null | undefined,
    verdict: ChecklistMarkResult | null,
): CallPageTone {
    if (answer !== true && answer !== false) return 'neutral';
    const expected: ChecklistMarkResult = answer ? 'done' : 'missed';
    if (verdict !== null && verdict !== expected) return 'neutral';
    return answer ? 'good' : 'bad';
}

/**
 * Окраска строки: строка вывода — окраской блока; пункт — по ответу на его
 * блок, когда ответы по пунктам есть (answerTone), иначе по тексту; прочий
 * текст — нейтрально. «Частично» в тексте пункта — жёлтое при любом ответе:
 * ни зелёным, ни красным такой пункт не назвать.
 */
function lineTone(
    line: ChecklistLine,
    blockTone: CallPageTone,
    marks: CallPageChecklistMarksView | null,
): CallPageTone {
    if (line.kind === 'summary') return blockTone;
    if (line.kind === 'other') return 'neutral';
    if (marks === null || line.result === 'partial') {
        return RESULT_TONES[line.result];
    }
    const answer = line.key === null ? null : marks[line.key];
    return answerTone(answer, line.verdict);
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
