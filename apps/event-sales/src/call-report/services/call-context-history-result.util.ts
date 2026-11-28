import { CALL_RESUME_TYPE, pickActiveAnalysis } from '@lib/call-lib';
import { CALL_REPORT_OUTCOME_ITEMS } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { CallHistoryNextStep } from './call-context-history.types';

/**
 * Итог прошлого звонка для истории паспорта: чтение записей `ais` одной
 * расшифровки. Чистые функции без DI, Bitrix и Prisma.
 *
 * `user_result` — JSON из базы произвольной формы: поле, которое не
 * объект или не строка, считается отсутствующим; исключений наружу нет.
 */

/** Минимум полей записи ais, нужный чтению итога звонка. */
export interface HistoryAiRecord {
    id: string;
    type?: string | null;
    status?: string | null;
    transcription_id?: string | null;
    result?: string | null;
    user_result?: unknown;
}

/** Итог прошлого звонка: резюме, исход (русская подпись) и следующий шаг. */
export interface CallHistoryResult {
    resume: string | null;
    outcome: string | null;
    nextStep: CallHistoryNextStep | null;
}

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Непустая строка в одну строку (переносы и повторные пробелы схлопнуты). */
function readText(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const text = value.replace(/\s+/g, ' ').trim();

    return text === '' ? null : text;
}

/** Подпись исхода по коду из справочника; неизвестный код — null. */
function readOutcomeLabel(value: unknown): string | null {
    if (typeof value !== 'string') return null;

    return (
        CALL_REPORT_OUTCOME_ITEMS.find(item => item.CODE === value)?.VALUE ??
        null
    );
}

/**
 * Следующий шаг из разбора. «Не назначен» (set = false) — известный факт;
 * шаг без описания или с непонятным set — неизвестность (null), чтобы не
 * сообщать модели того, чего в разборе нет.
 */
function readNextStep(value: unknown): CallHistoryNextStep | null {
    if (!isRecord(value)) return null;
    if (value.set === false) {
        return { set: false, description: null, date: null };
    }
    if (value.set !== true) return null;
    const description = readText(value.description);
    if (description === null) return null;

    return { set: true, description, date: readText(value.date) };
}

/** Резюме шага call-resume: первое непустое. */
function readStepResume(records: readonly HistoryAiRecord[]): string | null {
    for (const record of records) {
        if (record.type !== CALL_RESUME_TYPE) continue;
        const text = readText(record.result);
        if (text !== null) return text;
    }

    return null;
}

/**
 * Итог звонка по записям одной расшифровки. Действующий разбор (записи со
 * статусом superseded не считаются) даёт резюме, исход и следующий шаг; нет
 * разбора или в нём нет summary — резюме берётся из шага call-resume; нет
 * ни того, ни другого — поля пусты.
 */
export function readCallHistoryResult(
    records: readonly HistoryAiRecord[],
): CallHistoryResult {
    const analysis = pickActiveAnalysis(records);
    const raw = analysis ? analysis.user_result : null;
    const userResult = isRecord(raw) ? raw : null;
    if (userResult === null) {
        return {
            resume: readStepResume(records),
            outcome: null,
            nextStep: null,
        };
    }

    return {
        resume: readText(userResult.summary) ?? readStepResume(records),
        outcome: readOutcomeLabel(userResult.outcome),
        nextStep: readNextStep(userResult.nextStep),
    };
}
