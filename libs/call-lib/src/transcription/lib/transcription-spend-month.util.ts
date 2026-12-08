/**
 * Месяц расхода на распознавание — по Москве: границы в UTC для выборки и
 * подпись словами для оповещений. Отдельно от правил расхода
 * (transcription-spend.util), который их ре-экспортирует.
 */

/** Смещение Москвы от UTC, часов (перехода на летнее время нет). */
export const MOSCOW_UTC_OFFSET_HOURS = 3;

/** Месяц расхода и его границы в UTC (месяц — по Москве). */
export interface SpendMonthRange {
    /** Месяц в виде YYYY-MM. */
    month: string;
    /** Начало месяца по Москве, включительно. */
    from: Date;
    /** Начало следующего месяца по Москве, не включительно. */
    to: Date;
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

const monthKey = (year: number, monthIndex: number): string =>
    `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

const moscowMonthStart = (year: number, monthIndex: number): Date =>
    new Date(Date.UTC(year, monthIndex, 1, -MOSCOW_UTC_OFFSET_HOURS));

/** Текущий месяц по Москве: YYYY-MM. */
export function currentMoscowMonth(now: Date): string {
    const moscow = new Date(
        now.getTime() + MOSCOW_UTC_OFFSET_HOURS * 3_600_000,
    );
    return monthKey(moscow.getUTCFullYear(), moscow.getUTCMonth());
}

/**
 * Границы месяца по Москве. `month` не задан или кривой — текущий месяц.
 * `shift` сдвигает месяц: −1 — предыдущий.
 */
export function spendMonthRange(
    month: string | undefined,
    now: Date,
    shift = 0,
): SpendMonthRange {
    const match = MONTH_RE.exec(month ?? '') ?? [
        '',
        ...currentMoscowMonth(now).split('-'),
    ];
    const total = Number(match[1]) * 12 + Number(match[2]) - 1 + shift;
    const year = Math.floor(total / 12);
    const monthIndex = total % 12;
    return {
        month: monthKey(year, monthIndex),
        from: moscowMonthStart(year, monthIndex),
        to: moscowMonthStart(
            monthIndex === 11 ? year + 1 : year,
            (monthIndex + 1) % 12,
        ),
    };
}

const SPEND_MONTH_NAMES = [
    'январь',
    'февраль',
    'март',
    'апрель',
    'май',
    'июнь',
    'июль',
    'август',
    'сентябрь',
    'октябрь',
    'ноябрь',
    'декабрь',
] as const;

/** «ноябрь 2026» из YYYY-MM; кривой месяц — как есть. */
export function spendMonthLabel(month: string): string {
    const match = MONTH_RE.exec(month);
    return match
        ? `${SPEND_MONTH_NAMES[Number(match[2]) - 1]} ${match[1]}`
        : month;
}
