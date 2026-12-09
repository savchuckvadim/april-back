import {
    CALL_REPORT_ENDED_BY_CLIENT,
    CALL_REPORT_ISSUE_CONNECTION_LOST,
    CALL_REPORT_OUTCOME_CONNECTION_LOST,
    CALL_REPORT_RESULT_OUTCOME_CODES,
} from './pbx-aicall-report-facts.type';
import type { CallReportSectionCode } from './pbx-aicall-smart.type';

/**
 * Разделы разбора, до которых прерванный разговор не дошёл: закрытие и
 * работа с отказом. Код делает их неактуальными, а ограничители с такой
 * целью при прерванном разговоре не срабатывают — менеджера за них не винят.
 */
export const CALL_REPORT_CONNECTION_LOST_UNREACHED_SECTIONS = [
    'CLOSING',
    'REFUSAL',
] as const satisfies readonly CallReportSectionCode[];

/**
 * Факты разбора, из которых видно, что разговор прерван: обрыв связи (исход
 * или сбой) и признак «разговор закончил клиент по своим обстоятельствам»
 * (`endedBy`, focus-v3.9, 09.12.2026). Структурный тип: подходит и лёгкой
 * проекции `AnalyticsLiteReportFacts`, и DTO разбора из agent-gate (коды
 * там строками справочника). Старый разбор без `endedBy` — поля нет.
 */
export interface CallReportConnectionLostSource {
    outcome?: string | null;
    issues?: readonly { code: string }[] | null;
    endedBy?: string | null;
}

/**
 * Оборвалось до результата: исход разбора — «связь прервалась». Уже, чем
 * `isConnectionLostReported`: звонки, где до обрыва успели договориться или
 * получить отказ, сюда не входят.
 */
export function isConnectionLostOutcome(
    facts: Pick<CallReportConnectionLostSource, 'outcome'> | null | undefined,
): boolean {
    return facts?.outcome === CALL_REPORT_OUTCOME_CONNECTION_LOST;
}

/**
 * В разборе отмечен обрыв связи: исход «связь прервалась» ИЛИ среди сбоев
 * есть «связь прервалась». Пустые факты (нет разбора, старый разбор) — false.
 */
export function isConnectionLostReported(
    facts: CallReportConnectionLostSource | null | undefined,
): boolean {
    if (!facts) return false;
    if (facts.outcome === CALL_REPORT_OUTCOME_CONNECTION_LOST) return true;
    return (facts.issues ?? []).some(
        issue => issue.code === CALL_REPORT_ISSUE_CONNECTION_LOST,
    );
}

/**
 * Разговор закончил клиент по своим обстоятельствам (признак `endedBy`
 * разбора). Нет признака или чужое значение — false.
 */
export const isEndedByClient = (
    facts: Pick<CallReportConnectionLostSource, 'endedBy'> | null | undefined,
): boolean => facts?.endedBy === CALL_REPORT_ENDED_BY_CLIENT;

const RESULT_OUTCOMES: ReadonlySet<string> = new Set(
    CALL_REPORT_RESULT_OUTCOME_CODES,
);

/** Исход разбора — из тех, при которых разговор дошёл до результата. */
const hasResultOutcome = (
    facts: Pick<CallReportConnectionLostSource, 'outcome'> | null | undefined,
): boolean =>
    typeof facts?.outcome === 'string' && RESULT_OUTCOMES.has(facts.outcome);

/**
 * РАЗГОВОР ПРЕРВАН — не вина менеджера (решения владельца 26.11 и
 * 09.12.2026): отмечен обрыв связи (исход или сбой) ИЛИ разговор закончил
 * клиент по своим обстоятельствам. Один предикат на все страховки, которые
 * снимают с менеджера то, до чего разговор не дошёл: флаг «дверь закрыта»,
 * бейджи и доля следующего шага, сигнал руководителю, ограничители и пункты
 * методики о конце разговора. Исход при завершении клиентом остаётся
 * обычным («перезвон с датой», «отложено») — предикат его не меняет.
 */
export function isCallCutShort(
    facts: CallReportConnectionLostSource | null | undefined,
): boolean {
    return isConnectionLostReported(facts) || isEndedByClient(facts);
}

/**
 * Разговор прерван ДО РЕЗУЛЬТАТА: исход «связь прервалась» ИЛИ клиент
 * закончил разговор, а исход — не договорённость и не отказ
 * (CALL_REPORT_RESULT_OUTCOME_CODES). Уже, чем `isCallCutShort`: успел
 * менеджер при словах клиента зафиксировать дату («перезвон с датой») или
 * шаг («продвинут») — закрытие состоялось и оценивается как плюс
 * менеджеру, чек-листы — по общему описанию. Этим предикатом решаются
 * недостижимые разделы (закрытие, отказ) и чек-листы «Хвост» / 5К.
 */
export function isCallCutShortBeforeResult(
    facts:
        | Pick<CallReportConnectionLostSource, 'outcome' | 'endedBy'>
        | null
        | undefined,
): boolean {
    if (isConnectionLostOutcome(facts)) return true;
    return isEndedByClient(facts) && !hasResultOutcome(facts);
}
