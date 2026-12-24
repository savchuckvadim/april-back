/**
 * Конец местного дня портала для готовой копии дайджеста (решение владельца
 * 22.12.2026). Отдельный лёгкий файл: его читает и digest-period.util
 * (общий с хранилищем), поэтому он не тянет константы задач и отчёта.
 */
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import type { ETimeZone } from '@lib/shared/lib/date';
import { nextDay, type IsoDate } from '../../shared/lib/month-segments.util';

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Нижний предел TTL готовой копии у самой полуночи: копия не должна пережить
 * местный день (после полуночи он «вчера» и собирается заново).
 */
export const MIN_KEEP_TTL_SECONDS = 1;

/** 00:00 дня по поясу портала, мс. */
export const portalMidnight = (date: IsoDate, tz: ETimeZone): number =>
    dayjs.tz(`${date}T00:00:00`, tz).valueOf();

/**
 * Секунд до конца местного дня портала, если `date` — сегодняшний день
 * портала в момент `now`; иначе null.
 */
export function secondsToPortalDayEnd(
    date: IsoDate,
    now: Date,
    tz: ETimeZone,
): number | null {
    if (dayjs(now).tz(tz).format('YYYY-MM-DD') !== date) return null;
    const left = Math.ceil(
        (portalMidnight(nextDay(date), tz) - now.valueOf()) / 1000,
    );
    return Math.max(MIN_KEEP_TTL_SECONDS, left);
}
