import { BitrixDateTime, parsePortalInput } from '@lib/shared/lib/date';

/** Дата в строковых полях отдела сервиса: `28.12.2026 15:04`. */
export const toShortDateTime = (date: BitrixDateTime): string =>
    date.toCrmDateTime().slice(0, 16);

/** Календарный месяц даты по времени портала: `from` включён, `to` — нет. */
export const monthRange = (
    date: BitrixDateTime,
): { from: string; to: string } => {
    const [, month, year] = date.toCrmDate().split('.');
    const start = parsePortalInput(
        `01.${month}.${year}`,
        date.getPortalTimezone(),
    );
    return { from: start.format(), to: start.add(1, 'month').format() };
};
