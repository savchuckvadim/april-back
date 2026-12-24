/**
 * Местный день портала для админки записи (окно «ошибки за последние
 * дни»): пояс — по домену, как у хранилища показателей. Чистая функция.
 */
import { resolveTimezoneByDomain } from '@lib/shared/lib/date/timezone';

/** Сегодня `YYYY-MM-DD` по местному времени портала. */
export function kpiSheetPortalToday(domain: string, now: Date): string {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: resolveTimezoneByDomain(domain),
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(now);
    const pick = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find(part => part.type === type)?.value ?? '';
    return `${pick('year')}-${pick('month')}-${pick('day')}`;
}
