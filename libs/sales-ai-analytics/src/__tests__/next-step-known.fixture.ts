import type { AnalyticsLiteReportFacts } from '@lib/call-lib/call-report-analytics/types/analytics-lite.types';
import {
    CALL_REPORT_ENDED_BY_CLIENT,
    CALL_REPORT_ISSUE_CONNECTION_LOST,
    CALL_REPORT_OUTCOME_CODES,
    CALL_REPORT_OUTCOME_CONNECTION_LOST,
} from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-report-facts.type';

/**
 * Подставки тестов «следующий шаг при обрыве связи»: факты отчёта с исходом
 * и три вида следующего шага. Коды исходов — из справочника, не строками.
 */

/** Факты отчёта разбора с заданным исходом (остальное пусто). */
export const reportWith = (
    outcome: (typeof CALL_REPORT_OUTCOME_CODES)[number] | null,
): AnalyticsLiteReportFacts => ({
    outcome,
    issues: [],
    prices: [],
    upsellAttempted: null,
    upsellKind: null,
    selfIntro: null,
});

/** Разговор оборвался связью: исход «связь прервалась». */
export const LOST_REPORT = reportWith(CALL_REPORT_OUTCOME_CONNECTION_LOST);

/** Обычный разговор: исход «отказ» (не обрыв). */
export const REFUSED_REPORT = reportWith('refused');

/**
 * Обрыв отмечен только в списке сбоев: успели получить отказ, потом связь
 * прервалась. Для показателей шага — тот же обрыв, что и по исходу.
 */
export const REFUSED_LOST_ISSUE_REPORT: AnalyticsLiteReportFacts = {
    ...reportWith('refused'),
    issues: [{ code: CALL_REPORT_ISSUE_CONNECTION_LOST, quote: null }],
};

/**
 * Клиент закончил разговор по своим обстоятельствам (focus-v3.9): исход
 * обычный — «отложено», признак endedBy = client. Для показателей шага —
 * тот же прерванный разговор, что и обрыв.
 */
export const ENDED_BY_CLIENT_REPORT: AnalyticsLiteReportFacts = {
    ...reportWith('postponed'),
    endedBy: CALL_REPORT_ENDED_BY_CLIENT,
};

/** Шаг не назначен. */
export const STEP_NOT_SET = { set: false, date: null } as const;

/** Шаг назначен без даты. */
export const STEP_NO_DATE = { set: true, date: null } as const;

/** Шаг назначен с датой. */
export const STEP_DATED = { set: true, date: '2026-09-10' } as const;
