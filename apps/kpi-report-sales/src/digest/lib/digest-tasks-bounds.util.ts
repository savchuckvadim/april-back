/**
 * Границы дня D для задач дайджеста — в часовом поясе портала: D0 = 00:00,
 * T0 = начало рабочего дня по графику портала, D1 = 00:00 следующего дня.
 * Чистые функции.
 */
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import type { ETimeZone } from '@lib/shared/lib/date';
import { workingDayStart } from '@lib/portal-working-hours';
import { KPI_DIGEST_CLOSED_DAY_TTL_SECONDS } from '../constants/digest.const';
import { KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS } from '../constants/digest-tasks.const';
import { nextDay, type IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestTasksBounds } from '../types/digest-tasks.type';

dayjs.extend(utc);
dayjs.extend(timezone);

const midnight = (date: IsoDate, tz: ETimeZone): number =>
    dayjs.tz(`${date}T00:00:00`, tz).valueOf();

export function digestTasksBounds(
    date: IsoDate,
    tz: ETimeZone,
    dayStartHour: number,
    now: Date,
): DigestTasksBounds {
    return {
        date,
        d0: midnight(date, tz),
        t0: workingDayStart({ startHour: dayStartHour }, date, tz).valueOf(),
        d1: midnight(nextDay(date), tz),
        now: now.valueOf(),
    };
}

/**
 * TTL партиции задач: закрытый день (наступил D1 по поясу портала) — долго,
 * сегодня/будущее и обрезанная партиция — 5 минут.
 */
export function ttlForDigestTasks(
    bounds: Pick<DigestTasksBounds, 'd1' | 'now'>,
    truncated: boolean,
): number {
    return !truncated && bounds.now >= bounds.d1
        ? KPI_DIGEST_CLOSED_DAY_TTL_SECONDS
        : KPI_DIGEST_TASKS_OPEN_DAY_TTL_SECONDS;
}

/** Момент (мс) → ISO; нет момента — null. */
export const isoOf = (moment: number | null): string | null =>
    moment === null || !Number.isFinite(moment)
        ? null
        : new Date(moment).toISOString();
