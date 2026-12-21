/**
 * JSON колонки kpi_day_sync.check_result: итог сверки дня и рядом —
 * отметка срабатывания защиты от пустой выгрузки (`emptyReadGuard`).
 * Пишем их только мы; чужая форма читается как «нет». Чистые функции.
 */
import type { Prisma } from 'generated/prisma';
import type {
    KpiDayCheckResult,
    KpiDayEmptyReadMark,
    KpiDaySheetWriteMark,
} from '../types/kpi-day-sync.type';

/** Ключ отметки защиты от пустой выгрузки в JSON строки дня. */
const EMPTY_READ_GUARD_KEY = 'emptyReadGuard';

/** Ключ итога записи в Google-таблицу (строки источника sheet). */
const SHEET_WRITE_KEY = 'sheetWrite';

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const strings = (list: unknown): string[] =>
    Array.isArray(list)
        ? list.filter((line): line is string => typeof line === 'string')
        : [];

const numberOr0 = (field: unknown): number =>
    typeof field === 'number' ? field : 0;

const textOr = (field: unknown): string =>
    typeof field === 'string' ? field : '';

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

/** Итог записи в Google-таблицу из JSON строки дня; нет или чужая форма — null. */
export function parseSheetWriteMark(
    value: Prisma.JsonValue | null,
): KpiDaySheetWriteMark | null {
    if (!isObject(value)) return null;
    const mark = value[SHEET_WRITE_KEY];
    if (!isObject(mark)) return null;
    const { at, updated, appended, ms, requests, viaProxy } = mark;
    if (typeof at !== 'string' || typeof viaProxy !== 'boolean') return null;
    return {
        at,
        updated: numberOr0(updated),
        appended: numberOr0(appended),
        ms: numberOr0(ms),
        requests: numberOr0(requests),
        viaProxy,
        spreadsheetId: textOr(mark.spreadsheetId),
        tabName: textOr(mark.tabName),
    };
}

/** Итог записи в Google-таблицу → JSON. */
const sheetWriteJson = (
    mark: KpiDaySheetWriteMark,
): Prisma.InputJsonObject => ({
    at: mark.at,
    updated: mark.updated,
    appended: mark.appended,
    ms: mark.ms,
    requests: mark.requests,
    viaProxy: mark.viaProxy,
    spreadsheetId: mark.spreadsheetId,
    tabName: mark.tabName,
});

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
 * Новый JSON строки дня: итог сверки (новый или прежний), отметка защиты и
 * итог записи в Google-таблицу (новые, прежние или снятые — `null`). Части
 * друг друга не затирают.
 */
export function mergeDayJson(
    current: Prisma.JsonValue | null,
    patch: {
        checkResult?: KpiDayCheckResult;
        emptyReadMark?: KpiDayEmptyReadMark | null;
        sheetWrite?: KpiDaySheetWriteMark | null;
    },
): Prisma.InputJsonObject {
    const check = patch.checkResult ?? parseCheckResult(current);
    const mark =
        patch.emptyReadMark === undefined
            ? parseEmptyReadMark(current)
            : patch.emptyReadMark;
    const sheetWrite =
        patch.sheetWrite === undefined
            ? parseSheetWriteMark(current)
            : patch.sheetWrite;
    return {
        ...(check ? checkResultJson(check) : {}),
        ...(mark ? { [EMPTY_READ_GUARD_KEY]: markJson(mark) } : {}),
        ...(sheetWrite
            ? { [SHEET_WRITE_KEY]: sheetWriteJson(sheetWrite) }
            : {}),
    };
}
