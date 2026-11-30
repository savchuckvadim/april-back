/**
 * Длительность записи из колонки `transcriptions.duration`: в базе это строка
 * (VARCHAR) с секундами, а нужна — число.
 *
 * Чистая функция: без DI, Bitrix и Prisma.
 */

/** Целое или десятичное число секунд без знака, без порядка и без пробелов внутри. */
const SECONDS_PATTERN = /^\d+(\.\d+)?$/;

/**
 * Строка секунд → число. Пусто, мусор, отрицательное и нуль — null: так
 * длительность «неизвестна», а склейка сама возьмёт конец последнего сегмента.
 */
export function parseTranscriptionDurationSec(
    raw: string | null | undefined,
): number | null {
    if (typeof raw !== 'string') return null;
    const text = raw.trim();
    if (!SECONDS_PATTERN.test(text)) return null;
    const value = Number(text);

    return Number.isFinite(value) && value > 0 ? value : null;
}
