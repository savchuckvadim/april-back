/**
 * JSON колонки kpi_day_sync.check_result: итог сверки дня и рядом —
 * отметка срабатывания защиты от пустой выгрузки (`emptyReadGuard`).
 * Пишем их только мы; чужая форма читается как «нет». Чистые функции.
 */
import type { Prisma } from 'generated/prisma';
import type {
    KpiDayCheckResult,
    KpiDayEmptyReadMark,
} from '../types/kpi-day-sync.type';

/** Ключ отметки защиты от пустой выгрузки в JSON строки дня. */
const EMPTY_READ_GUARD_KEY = 'emptyReadGuard';

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const strings = (list: unknown): string[] =>
    Array.isArray(list)
        ? list.filter((line): line is string => typeof line === 'string')
        : [];

const numberOr0 = (field: unknown): number =>
    typeof field === 'number' ? field : 0;

/** Json сверки → итог; чужая форма — null. */
export function parseCheckResult(
    value: Prisma.JsonValue | null,
): KpiDayCheckResult | null {
    if (!isObject(value)) return null;
    const { checkedAt, from, to, matched, mismatched, sample } = value;
    if (
        typeof checkedAt !== 'string' ||
        typeof from !== 'string' ||
        typeof to !== 'string' ||
        typeof matched !== 'number' ||
        typeof mismatched !== 'number' ||
        !Array.isArray(sample)
    ) {
        return null;
    }
    return {
        checkedAt,
        from,
        to,
        matched,
        matchedNonZero: numberOr0(value.matchedNonZero),
        mismatched,
        skipped: numberOr0(value.skipped),
        notes: strings(value.notes),
        sample: strings(sample),
    };
}

/** Отметка защиты от пустой выгрузки из JSON строки дня; нет — null. */
export function parseEmptyReadMark(
    value: Prisma.JsonValue | null,
): KpiDayEmptyReadMark | null {
    if (!isObject(value)) return null;
    const mark = value[EMPTY_READ_GUARD_KEY];
    if (!isObject(mark)) return null;
    const { stored, read, at } = mark;
    return typeof stored === 'number' &&
        typeof read === 'number' &&
        typeof at === 'string'
        ? { stored, read, at }
        : null;
}

/** Итог сверки → JSON (без отметки защиты). */
function checkResultJson(result: KpiDayCheckResult): Prisma.InputJsonObject {
    return {
        checkedAt: result.checkedAt,
        from: result.from,
        to: result.to,
        matched: result.matched,
        matchedNonZero: result.matchedNonZero,
        mismatched: result.mismatched,
        skipped: result.skipped,
        notes: [...result.notes],
        sample: [...result.sample],
    };
}

/** Отметка → JSON. */
const markJson = (mark: KpiDayEmptyReadMark): Prisma.InputJsonObject => ({
    stored: mark.stored,
    read: mark.read,
    at: mark.at,
});

/**
 * Новый JSON строки дня: итог сверки (новый или прежний) и отметка защиты
 * (новая, прежняя или снятая — `null`). Части друг друга не затирают.
 */
export function mergeDayJson(
    current: Prisma.JsonValue | null,
    patch: {
        checkResult?: KpiDayCheckResult;
        emptyReadMark?: KpiDayEmptyReadMark | null;
    },
): Prisma.InputJsonObject {
    const check = patch.checkResult ?? parseCheckResult(current);
    const mark =
        patch.emptyReadMark === undefined
            ? parseEmptyReadMark(current)
            : patch.emptyReadMark;
    return {
        ...(check ? checkResultJson(check) : {}),
        ...(mark ? { [EMPTY_READ_GUARD_KEY]: markJson(mark) } : {}),
    };
}
