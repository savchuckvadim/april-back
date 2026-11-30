import { periodText } from './owner-report.format';

/**
 * Тексты предварительного отчёта (текущий месяц по вчера): заголовок,
 * подпись периода и примечание в шапке. Подпись периода уходит и модели,
 * которая пишет резюме.
 */

export const OWNER_REPORT_PRELIMINARY_TEXT = {
    title: 'Предварительный отчёт',
    periodSuffix: 'месяц не закончен',
} as const;

/** «1–29 ноября 2026, месяц не закончен». */
export function preliminaryPeriodLabel(from: string, to: string): string {
    return `${periodText(from, to)}, ${OWNER_REPORT_PRELIMINARY_TEXT.periodSuffix}`;
}

/** YYYY-MM-DD → «29.11». */
const dayMonthText = (date: string): string =>
    `${date.slice(8, 10)}.${date.slice(5, 7)}`;

/** Примечание о неполном месяце; to — последний день данных. */
export function preliminaryNote(to: string): string {
    return (
        `Месяц не закончен: в отчёте данные по ${dayMonthText(to)} включительно. ` +
        'Сравнение идёт с прошлым месяцем целиком, поэтому числа в штуках ниже, чем будут по итогам месяца.'
    );
}

/**
 * Примечание — первой фразой строки под заголовком (там же «База отчёта»);
 * базы нет — строка состоит из одного примечания.
 */
export function withPreliminaryNote(base: string | null, to: string): string {
    const note = preliminaryNote(to);
    return base ? `${note} ${base}` : note;
}
