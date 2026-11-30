import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import type { ETimeZone } from '@lib/shared/lib/date';
import type { VoximplantCallRow } from '../services/voximplant-calls.service';
import {
    isWithinWorkingHours,
    type PortalWorkingHours,
} from '../../shared/working-hours/working-hours.model';
import { workingMinutesBefore } from '../../shared/working-hours/working-minutes.util';

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Тревога «звонков нет» (30.11.2026): в рабочее время — будни, 10:00–18:00
 * по времени портала, по календарю портала — у сотрудников отдела продаж
 * нет новых звонков больше N рабочих часов. Чистые правила без DI и
 * запросов: считаются по звонкам, которые скан и так получил.
 */

/** Рабочие часы для тревоги: с 10:00 до 18:00, дни — по календарю портала. */
export const SILENCE_WORK_START_HOUR = 10;
export const SILENCE_WORK_END_HOUR = 18;

const MINUTES_IN_HOUR = 60;

/** График портала, суженный до окна тревоги (дни, праздники и пояс — портала). */
export function silenceWorkingHours(
    hours: PortalWorkingHours,
): PortalWorkingHours {
    return {
        ...hours,
        startHour: SILENCE_WORK_START_HOUR,
        endHour: SILENCE_WORK_END_HOUR,
    };
}

/** Время начала самого позднего звонка выборки, мс; звонков (с читаемой датой) нет — null. */
export function lastCallStartMs(
    rows: readonly Pick<VoximplantCallRow, 'CALL_START_DATE'>[],
): number | null {
    let last: number | null = null;
    for (const row of rows) {
        const ms = Date.parse(row.CALL_START_DATE ?? '');
        if (Number.isFinite(ms) && (last === null || ms > last)) last = ms;
    }
    return last;
}

export interface SilenceInput {
    /** Начало самого позднего звонка; нет звонков — null (тогда считаем от начала окна скана). */
    lastCallMs: number | null;
    /** Начало окна скана, мс: звонков позже него в выборке нет. */
    windowStartMs: number;
    /** Порог тишины, рабочих часов (0 — тревога выключена). */
    hours: number;
    now: Date;
    /** График портала с окном тревоги (silenceWorkingHours). */
    working: PortalWorkingHours;
    timezone: ETimeZone;
}

/**
 * Тишина: сейчас рабочее время и с последнего звонка прошло больше порога
 * РАБОЧИХ часов. Возвращает момент, с которого звонков нет, или null —
 * тревоги нет (выключена, ночь, выходной, праздник, звонки были недавно).
 */
export function silentSince(input: SilenceInput): Date | null {
    if (input.hours <= 0) return null;
    if (!isWithinWorkingHours(input.working, input.now, input.timezone)) {
        return null;
    }
    const since = input.lastCallMs ?? input.windowStartMs;
    const threshold = workingMinutesBefore(
        input.working,
        input.now,
        input.hours * MINUTES_IN_HOUR,
        input.timezone,
    );
    return since < threshold.getTime() ? new Date(since) : null;
}

/** Сутки по времени портала (YYYY-MM-DD) — ключ «одно сообщение в сутки». */
export function portalDayKey(now: Date, timezoneName: ETimeZone): string {
    return dayjs(now).tz(timezoneName).format('YYYY-MM-DD');
}

/** Время для сообщения: сегодня — «15:30», раньше — «27.11 15:30», по времени портала. */
export function silenceSinceLabel(
    since: Date,
    now: Date,
    timezoneName: ETimeZone,
): string {
    const local = dayjs(since).tz(timezoneName);
    const sameDay = local.isSame(dayjs(now).tz(timezoneName), 'day');
    return local.format(sameDay ? 'HH:mm' : 'DD.MM HH:mm');
}

/** Текст сообщения в Telegram. */
export const silenceMessage = (domain: string, sinceLabel: string): string =>
    `На портале ${domain} с ${sinceLabel} нет новых звонков сотрудников отдела продаж — проверьте телефонию и список сотрудников.`;
