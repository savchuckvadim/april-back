import {
    CALL_HISTORY_LABELS,
    CALL_HISTORY_LINE_MAX_CHARS,
    CALL_HISTORY_MIN_RESUME_CHARS,
} from './call-context-history.const';
import type {
    CallHistoryNextStep,
    CallPassportHistoryItem,
} from './call-context-history.types';
import { trim } from './call-context-text.util';

/**
 * Печать истории прошлых звонков для промпта разбора: одна строка на
 * звонок — «• [дата] резюме. Итог: исход. Договорились: шаг (дата).»
 * Части без данных опускаются целиком. Чистые функции без DI.
 */

const TERMINAL_PUNCTUATION = /[.!?…]$/;
const TRAILING_PUNCTUATION = /[.!?…]+$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/** Предложение: точка в конце, если там ещё нет знака. */
const sentence = (text: string): string =>
    TERMINAL_PUNCTUATION.test(text) ? text : `${text}.`;

/** Дата шага из разбора (YYYY-MM-DD) — в виде ДД.ММ.ГГГГ; иной формат — как есть. */
function formatStepDate(raw: string): string {
    const match = ISO_DATE.exec(raw);

    return match ? `${match[3]}.${match[2]}.${match[1]}` : raw;
}

function renderOutcome(outcome: string | null | undefined): string | null {
    if (!outcome) return null;

    return sentence(
        `${CALL_HISTORY_LABELS.outcome}: ${outcome.replace(TRAILING_PUNCTUATION, '')}`,
    );
}

function renderNextStep(
    step: CallHistoryNextStep | null | undefined,
): string | null {
    if (!step) return null;
    if (!step.set) return CALL_HISTORY_LABELS.stepNotSet;
    if (!step.description) return null;
    const date = step.date ? ` (${formatStepDate(step.date)})` : '';

    return sentence(
        `${CALL_HISTORY_LABELS.agreed}: ` +
            `${step.description.replace(TRAILING_PUNCTUATION, '')}${date}`,
    );
}

/**
 * Текст строки истории без даты. Резюме сокращается так, чтобы хвост
 * (исход и шаг — самое ценное для продолжения разговора) уместился в
 * предел строки целиком; хвоста нет — как раньше: резюме или «резюме
 * отсутствует», обрезанные до предела.
 */
export function renderHistoryBody(item: CallPassportHistoryItem): string {
    const max = CALL_HISTORY_LINE_MAX_CHARS;
    const tail = [renderOutcome(item.outcome), renderNextStep(item.nextStep)]
        .filter((part): part is string => part !== null)
        .join(' ');
    if (tail === '') {
        return trim(item.resume ?? CALL_HISTORY_LABELS.noResume, max);
    }
    // Место под резюме: предел минус хвост, пробел и многоточие.
    const budget = Math.max(
        CALL_HISTORY_MIN_RESUME_CHARS,
        max - tail.length - 2,
    );
    const head = item.resume ? sentence(trim(item.resume, budget)) : null;

    return trim(head ? `${head} ${tail}` : tail, max);
}

/** Строка истории: «  • [дата] текст». */
export function renderHistoryLine(item: CallPassportHistoryItem): string {
    const date = item.startedAt
        ? new Date(item.startedAt).toLocaleDateString('ru-RU')
        : CALL_HISTORY_LABELS.unknownDate;

    return `  • [${date}] ${renderHistoryBody(item)}`;
}
