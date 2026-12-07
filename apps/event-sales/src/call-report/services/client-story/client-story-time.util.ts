import type { SalesListRecord } from '@lib/portal-lib/pbx/pbx-sales-list-reader';

/**
 * Время записей списков отчётности для истории клиента — чистые функции.
 *
 * Значения дат списка приезжают и русским форматом «дд.мм.гггг чч:мм:сс»
 * (часы портала), и ISO. Для сравнения со звонком строка без пояса
 * читается так же, как в раскладке связей (callListEventTime): местным
 * временем сервера; в отличие от неё — с секундами: отчёт о звонке и план
 * следующего события пишутся с разницей в секунду. Подписи для задания
 * берутся из самой строки, без пересчёта поясов: «как в списке».
 */

const RU = /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/;

/** Момент строки даты списка числом; не дата — null. */
export function listMoment(raw: string | null | undefined): number | null {
    if (!raw) return null;
    const ru = RU.exec(raw);
    if (ru) {
        const time = new Date(
            Number(ru[3]),
            Number(ru[2]) - 1,
            Number(ru[1]),
            Number(ru[4] ?? 0),
            Number(ru[5] ?? 0),
            Number(ru[6] ?? 0),
        ).getTime();
        return Number.isFinite(time) ? time : null;
    }
    const time = Date.parse(raw);
    return Number.isFinite(time) ? time : null;
}

/** Части даты из строки списка (без пересчёта поясов). */
function wallClock(
    raw: string | null | undefined,
): { date: string; time: string | null } | null {
    if (!raw) return null;
    const ru = RU.exec(raw);
    if (ru) {
        return {
            date: `${ru[1]}.${ru[2]}.${ru[3]}`,
            time: ru[4] ? `${ru[4]}:${ru[5]}` : null,
        };
    }
    const iso = ISO.exec(raw);
    if (iso) {
        return {
            date: `${iso[3]}.${iso[2]}.${iso[1]}`,
            time: iso[4] ? `${iso[4]}:${iso[5]}` : null,
        };
    }
    return null;
}

/** «ДД.ММ.ГГГГ» из строки списка; не дата — null. */
export function listDateLabel(raw: string | null | undefined): string | null {
    return wallClock(raw)?.date ?? null;
}

/** «ДД.ММ.ГГГГ ЧЧ:ММ» (или только дата) из строки списка; не дата — null. */
export function listDateTimeLabel(
    raw: string | null | undefined,
): string | null {
    const parts = wallClock(raw);
    if (!parts) return null;
    return parts.time ? `${parts.date} ${parts.time}` : parts.date;
}

/** Строка момента записи: дата события, иначе дата создания. */
export function recordTimeRaw(record: SalesListRecord): string | null {
    return listMoment(record.eventDate) !== null
        ? record.eventDate
        : record.createdAt;
}

/** Момент записи: дата события, иначе дата создания; нет — null. */
export function recordMoment(record: SalesListRecord): number | null {
    return listMoment(recordTimeRaw(record));
}

/** «ДД.ММ» из «ДД.ММ.ГГГГ» — короткая дата для классификатора. */
export function shortDate(date: string | null): string | null {
    return date ? date.slice(0, 5) : null;
}
