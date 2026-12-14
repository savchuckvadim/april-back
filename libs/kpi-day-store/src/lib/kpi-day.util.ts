/**
 * Дни хранилища: строки `YYYY-MM-DD` без часовых поясов (разбор по
 * компонентам через Date.UTC — без сдвига дня от пояса сервера), диапазоны
 * и разбиение по календарным месяцам. Чистые функции.
 */

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Строка — существующий день `YYYY-MM-DD` (31.02 — нет). */
export function isIsoDay(value: string): boolean {
    const match = ISO_DAY_RE.exec(value);
    if (!match) return false;
    const [, yyyy, mm, dd] = match;
    const probe = new Date(Date.UTC(+yyyy, +mm - 1, +dd));
    return (
        probe.getUTCFullYear() === +yyyy &&
        probe.getUTCMonth() === +mm - 1 &&
        probe.getUTCDate() === +dd
    );
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** Date (UTC-компоненты) → `YYYY-MM-DD`. */
export function isoDayOfUtc(date: Date): string {
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** День со сдвигом на `days` (отрицательный — назад). */
export function shiftIsoDay(day: string, days: number): string {
    const [yyyy, mm, dd] = day.split('-').map(Number);
    return isoDayOfUtc(new Date(Date.UTC(yyyy, mm - 1, dd + days)));
}

const DAY_MS = 24 * 60 * 60 * 1000;

const utcOf = (day: string): number => {
    const [yyyy, mm, dd] = day.split('-').map(Number);
    return Date.UTC(yyyy, mm - 1, dd);
};

/** Сколько дней в [from..to] включительно — арифметикой, без перебора. */
export function daysInRange(from: string, to: string): number {
    if (from > to) return 0;
    return Math.round((utcOf(to) - utcOf(from)) / DAY_MS) + 1;
}

/** Дни [from..to] включительно; перевёрнутый диапазон — пусто. */
export function enumerateIsoDays(from: string, to: string): string[] {
    const days: string[] = [];
    for (let day = from; day <= to; day = shiftIsoDay(day, 1)) {
        days.push(day);
    }
    return days;
}

/** Последний день месяца дня `YYYY-MM-DD`. */
function monthEnd(day: string): string {
    const [yyyy, mm] = day.split('-').map(Number);
    return isoDayOfUtc(new Date(Date.UTC(yyyy, mm, 0)));
}

/** Диапазон дней (включительно). */
export interface IsoDayRange {
    from: string;
    to: string;
}

/**
 * Диапазон → куски по календарным месяцам (края обрезаны по диапазону):
 * 2026-01-15..2026-03-10 → [01-15..01-31, 02-01..02-28, 03-01..03-10].
 */
export function splitIsoRangeByMonths(from: string, to: string): IsoDayRange[] {
    const ranges: IsoDayRange[] = [];
    let start = from;
    while (start <= to) {
        const end = monthEnd(start);
        const last = end < to ? end : to;
        ranges.push({ from: start, to: last });
        start = shiftIsoDay(last, 1);
    }
    return ranges;
}

/** Сколько календарных месяцев задевает диапазон. */
export function monthsSpanned(from: string, to: string): number {
    if (from > to) return 0;
    const [fy, fm] = from.split('-').map(Number);
    const [ty, tm] = to.split('-').map(Number);
    return (ty - fy) * 12 + (tm - fm) + 1;
}
