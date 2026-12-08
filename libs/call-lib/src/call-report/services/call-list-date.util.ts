import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import type { SalesListRecord } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import type { ETimeZone } from '@lib/shared/lib/date';

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Время записей списков отчётности («ОП История», «ОП KPI») — чистые функции,
 * одни на привязку звонка к записи отчёта (call-report-list-truth) и на
 * историю клиента в задании разбора (client-story в event-sales).
 *
 * Значения дат списка приезжают русским форматом «дд.мм.гггг чч:мм:сс» или
 * ISO. Строка без пояса — это часы ПОРТАЛА: приложение пишет дату события
 * как `nowCrmDateTime(portal.getTimezone())`. Поэтому для сравнения со
 * звонком такая строка читается в поясе портала, а не сервера (08.12.2026:
 * сервер на проде в UTC, портал в Москве — записи «уезжали» на три часа:
 * отчёт, записанный за три часа до звонка, принимался за отчёт об этом
 * звонке, а ближайшая по времени запись выбиралась со сдвигом). ISO со
 * смещением — момент уже абсолютный. Секунды учитываются: отчёт о звонке и
 * план следующего события пишутся с разницей в секунду. Подписи берутся из
 * самой строки, без пересчёта поясов: «как в списке».
 */

const RU = /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/;
/** Смещение в конце ISO-строки: «Z», «+03:00», «+0300». */
const ISO_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const DAY_MS = 24 * 60 * 60_000;

/** Части даты из строки списка — как написано, без пересчёта поясов. */
interface WallClock {
    year: string;
    month: string;
    day: string;
    /** Время «чч:мм»; в строке только дата — null. */
    time: string | null;
    seconds: string;
}

function wallClock(raw: string | null | undefined): WallClock | null {
    if (!raw) return null;
    const ru = RU.exec(raw);
    if (ru) {
        return {
            year: ru[3],
            month: ru[2],
            day: ru[1],
            time: ru[4] ? `${ru[4]}:${ru[5]}` : null,
            seconds: ru[6] ?? '00',
        };
    }
    const iso = ISO.exec(raw);
    if (iso) {
        return {
            year: iso[1],
            month: iso[2],
            day: iso[3],
            time: iso[4] ? `${iso[4]}:${iso[5]}` : null,
            seconds: iso[6] ?? '00',
        };
    }
    return null;
}

/** Строка — ISO со смещением: момент абсолютный, пояс портала не нужен. */
const hasOffset = (raw: string): boolean =>
    ISO.test(raw) && ISO_OFFSET.test(raw.trim());

/**
 * Момент строки даты списка числом; не дата — null. Строка без пояса —
 * часы портала `portalTz`; ISO со смещением — как есть.
 */
export function listMoment(
    raw: string | null | undefined,
    portalTz: ETimeZone,
): number | null {
    const parts = wallClock(raw);
    if (!raw || !parts) return null;
    if (hasOffset(raw)) {
        const absolute = Date.parse(raw.trim());
        return Number.isFinite(absolute) ? absolute : null;
    }
    const clock = `${parts.time ?? '00:00'}:${parts.seconds}`;
    const time = dayjs
        .tz(`${parts.year}-${parts.month}-${parts.day}T${clock}`, portalTz)
        .valueOf();
    return Number.isFinite(time) ? time : null;
}

/** «ДД.ММ.ГГГГ» из строки списка; не дата — null. */
export function listDateLabel(raw: string | null | undefined): string | null {
    const parts = wallClock(raw);
    return parts ? `${parts.day}.${parts.month}.${parts.year}` : null;
}

/** «ДД.ММ.ГГГГ ЧЧ:ММ» (или только дата) из строки списка; не дата — null. */
export function listDateTimeLabel(
    raw: string | null | undefined,
): string | null {
    const parts = wallClock(raw);
    const date = listDateLabel(raw);
    if (!parts || !date) return null;
    return parts.time ? `${date} ${parts.time}` : date;
}

/** Строка момента записи: дата события, иначе дата создания. */
export function recordTimeRaw(record: SalesListRecord): string | null {
    return wallClock(record.eventDate) !== null
        ? record.eventDate
        : record.createdAt;
}

/** Момент записи: дата события, иначе дата создания; нет — null. */
export function recordMoment(
    record: SalesListRecord,
    portalTz: ETimeZone,
): number | null {
    return listMoment(recordTimeRaw(record), portalTz);
}

/**
 * Самый поздний возможный момент записи. У строки со временем — сам момент;
 * у строки только с датой время внутри дня неизвестно — конец её дня по
 * часам портала. Нет даты — null.
 */
export function recordLatestMoment(
    record: SalesListRecord,
    portalTz: ETimeZone,
): number | null {
    const raw = recordTimeRaw(record);
    const at = listMoment(raw, portalTz);
    if (at === null) return null;
    return wallClock(raw)?.time ? at : at + DAY_MS - 1;
}
