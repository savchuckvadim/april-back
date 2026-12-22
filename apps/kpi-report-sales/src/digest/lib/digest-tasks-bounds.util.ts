/**
 * Границы дня D для задач дайджеста — в часовом поясе портала: D0 = 00:00,
 * T0 = начало рабочего дня по графику портала, D1 = 00:00 следующего дня.
 * Чистые функции.
 */
import type { ETimeZone } from '@lib/shared/lib/date';
import { workingDayStart } from '@lib/portal-working-hours';
import { KPI_DIGEST_CLOSED_DAY_TTL_SECONDS } from '../constants/digest.const';
import { KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS } from '../constants/digest-tasks.const';
import { nextDay, type IsoDate } from '../../shared/lib/month-segments.util';
import { MIN_KEEP_TTL_SECONDS, portalMidnight } from './digest-day-end.util';
import type { DigestTasksBounds } from '../types/digest-tasks.type';

export function digestTasksBounds(
    date: IsoDate,
    tz: ETimeZone,
    dayStartHour: number,
    now: Date,
): DigestTasksBounds {
    return {
        date,
        d0: portalMidnight(date, tz),
        t0: workingDayStart({ startHour: dayStartHour }, date, tz).valueOf(),
        d1: portalMidnight(nextDay(date), tz),
        now: now.valueOf(),
    };
}

/**
 * TTL партиции задач: закрытый день (наступил D1 по поясу портала) — долго;
 * обрезанная партиция — 5 минут; сегодняшняя — 5 минут, а при готовой копии
 * (`keepToday`, решение владельца 22.12.2026) — до конца местного дня.
 */
export function ttlForDigestTasks(
    bounds: Pick<DigestTasksBounds, 'd0' | 'd1' | 'now'>,
    truncated: boolean,
    keepToday = false,
): number {
    if (truncated) return KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS;
    if (bounds.now >= bounds.d1) return KPI_DIGEST_CLOSED_DAY_TTL_SECONDS;
    if (keepToday && bounds.now >= bounds.d0) {
        const left = Math.ceil((bounds.d1 - bounds.now) / 1000);
        return Math.max(MIN_KEEP_TTL_SECONDS, left);
    }
    return KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS;
}

/** Момент (мс) → ISO; нет момента — null. */
export const isoOf = (moment: number | null): string | null =>
    moment === null || !Number.isFinite(moment)
        ? null
        : new Date(moment).toISOString();
