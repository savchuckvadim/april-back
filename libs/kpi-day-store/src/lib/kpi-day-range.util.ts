import { BadRequestException } from '@nestjs/common';
import {
    KPI_DAY_STORE_MAX_YEAR,
    KPI_DAY_STORE_MIN_YEAR,
} from '../constants/kpi-day-store.const';
import { daysInRange, isIsoDay, monthsSpanned } from './kpi-day.util';

const yearOf = (day: string): number => Number(day.slice(0, 4));
const inYears = (day: string): boolean =>
    yearOf(day) >= KPI_DAY_STORE_MIN_YEAR &&
    yearOf(day) <= KPI_DAY_STORE_MAX_YEAR;

/** Предел диапазона: дней или календарных месяцев. */
export type KpiDayRangeLimit = { days: number } | { months: number };

/**
 * Проверка диапазона дней админ-ручки: оба края — существующие дни в годах
 * хранилища, начало не позже конца, ширина в пределе (арифметикой, до
 * перебора дней). Нарушение — 400 с текстом.
 */
export function assertDayRange(
    from: string,
    to: string,
    limit: KpiDayRangeLimit,
): void {
    if (!isIsoDay(from) || !isIsoDay(to)) {
        throw new BadRequestException(
            `Неверный период «${from} — ${to}»: ожидаются дни YYYY-MM-DD.`,
        );
    }
    if (!inYears(from) || !inYears(to)) {
        throw new BadRequestException(
            `Период «${from} — ${to}» вне лет ${KPI_DAY_STORE_MIN_YEAR}–${KPI_DAY_STORE_MAX_YEAR}.`,
        );
    }
    if (from > to) {
        throw new BadRequestException(
            `Начало периода (${from}) позже конца (${to}).`,
        );
    }
    if ('days' in limit && daysInRange(from, to) > limit.days) {
        throw new BadRequestException(
            `Период шире ${limit.days} дней — сузьте диапазон.`,
        );
    }
    if ('months' in limit && monthsSpanned(from, to) > limit.months) {
        throw new BadRequestException(
            `Период шире ${limit.months} месяцев — сузьте диапазон.`,
        );
    }
}
