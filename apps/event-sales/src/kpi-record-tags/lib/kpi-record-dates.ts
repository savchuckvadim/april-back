import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezone);

/** Время записи списка без смещения: как его отдаёт `lists.element.get`. */
const NAIVE_FORMATS = [
    'DD.MM.YYYY HH:mm:ss',
    'DD.MM.YYYY HH:mm',
    'YYYY-MM-DD HH:mm:ss',
    'YYYY-MM-DDTHH:mm:ss',
];

/** Явное смещение в строке: `Z`, `+03:00`, `+0300`. */
const EXPLICIT_OFFSET = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

/** Дата записи в начале строки: `DD.MM.YYYY…` или `YYYY-MM-DD…`. */
const RU_DAY = /^(\d{2})\.(\d{2})\.(\d{4})/;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})/;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Пояс с таким именем известен ICU (IANA, например `Asia/Irkutsk`). */
export function isKnownTimeZone(zone: string): boolean {
    try {
        return Boolean(
            new Intl.DateTimeFormat('en-US', {
                timeZone: zone,
            }).resolvedOptions().timeZone,
        );
    } catch {
        return false;
    }
}

/**
 * Момент создания записи (DATE_CREATE) — для окна «свои записи 72 часа».
 * Со смещением в строке — момент как есть. Без смещения Битрикс отдаёт
 * системные даты в поясе пользователя приложения (вебхука), если у него
 * задан личный пояс, иначе — в поясе портала: стенное время читается в
 * `userZone ?? portalZone`, а не в поясе процесса Nest. Не разобралось —
 * null.
 */
export function recordCreatedAt(
    raw: string | null,
    portalZone: string,
    userZone: string | null,
): Date | null {
    const value = raw?.trim();
    if (!value) return null;
    if (EXPLICIT_OFFSET.test(value)) {
        const instant = dayjs(value);
        return instant.isValid() ? instant.toDate() : null;
    }
    const naive = dayjs(value, NAIVE_FORMATS, true);
    if (!naive.isValid()) return null;
    const zone = userZone && isKnownTimeZone(userZone) ? userZone : portalZone;
    return dayjs.tz(naive.format('YYYY-MM-DDTHH:mm:ss'), zone).toDate();
}

/** Границы выборки «сутки вокруг дня»: строго после и строго до (YYYY-MM-DD). */
export interface KpiRecordDayBounds {
    readonly after: string;
    readonly before: string;
}

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Местный день записи `YYYY-MM-DD` — дата «Даты события», как её хранит
 * и показывает список (стенное время портала), а не день UTC. Не
 * разобралось — null.
 */
export function localDayOf(eventDate: string | null): string | null {
    const value = eventDate?.trim() ?? '';
    const ru = RU_DAY.exec(value);
    const iso = ru ? null : ISO_DAY.exec(value);
    const [year, month, day] = ru
        ? [ru[3], ru[2], ru[1]]
        : iso
          ? [iso[1], iso[2], iso[3]]
          : [];
    if (!year || !month || !day) return null;
    const dayStart = Date.UTC(Number(year), Number(month) - 1, Number(day));
    return Number.isFinite(dayStart) ? isoDay(dayStart) : null;
}

/**
 * Окно выборки строк того же дня по «Дате события» — из МЕСТНОГО дня записи
 * ({@link localDayOf}), а не из дня UTC: у раннего утра на восточном
 * портале день UTC — вчерашний, и строка выпала бы из окна. Окно — вчера <
 * x < завтра; точное совпадение даты проверяет вызывающий. Не разобралось —
 * null.
 */
export function localDayBounds(
    eventDate: string | null,
): KpiRecordDayBounds | null {
    const day = localDayOf(eventDate);
    if (!day) return null;
    const dayStart = Date.parse(`${day}T00:00:00.000Z`);
    return {
        after: isoDay(dayStart - DAY_MS),
        before: isoDay(dayStart + DAY_MS),
    };
}
