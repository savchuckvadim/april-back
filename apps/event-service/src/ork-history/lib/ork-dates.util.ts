/**
 * Даты «ОРК История» и задач Битрикса.
 *
 * Все даты сравниваются в «портальном локальном» времени строковым разбором —
 * без таймзонной математики: и `ork_event_date` элементов («dd.MM.yyyy
 * HH:mm:ss»), и ISO задач Bitrix несут время портала, поэтому смещение
 * игнорируем и сравниваем компоненты как есть.
 */

/** ISO Bitrix ('2026-05-04T11:50:08+03:00') -> мс в портальном времени. */
export const isoToPortalMs = (iso: string): number | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(
        iso ?? '',
    );
    if (!m) return null;
    return Date.UTC(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6] ?? 0),
    );
};

/** 'dd.MM.yyyy HH:mm:ss' (ork_event_date) -> мс в портальном времени. */
export const crmDateToPortalMs = (value: string): number | null => {
    const m =
        /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(
            value ?? '',
        );
    if (!m) return null;
    return Date.UTC(
        Number(m[3]),
        Number(m[2]) - 1,
        Number(m[1]),
        Number(m[4] ?? 0),
        Number(m[5] ?? 0),
        Number(m[6] ?? 0),
    );
};

/** ISO Bitrix -> 'dd.MM.yyyy HH:mm:ss' (формат ork_event_date). */
export const isoToCrmDateTime = (iso: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(
        iso ?? '',
    );
    if (!m) return '';
    return `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}:${m[6] ?? '00'}`;
};
