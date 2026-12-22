/**
 * Время сборки частей дайджеста: устарела ли часть для фонового обновления
 * и «данные на» — самое раннее время сборки частей ответа. Чистые функции.
 */

/** Часть собрана раньше порога свежести (нет порога — не устарела). */
export const isBuiltBefore = (
    builtAt: string | undefined,
    freshSince: number | undefined,
): boolean => {
    if (freshSince === undefined) return false;
    const builtMs = builtAt ? Date.parse(builtAt) : NaN;
    return !Number.isFinite(builtMs) || builtMs < freshSince;
};

/**
 * Самое раннее время сборки среди частей ответа (ISO) — «данные на». Части,
 * которых нет (null, выключены), и нечитаемые метки пропускаются; частей нет
 * вовсе — null.
 */
export function earliestBuiltAt(
    builtAts: readonly (string | null | undefined)[],
): string | null {
    let earliest: number | null = null;
    for (const builtAt of builtAts) {
        const ms = builtAt ? Date.parse(builtAt) : NaN;
        if (Number.isFinite(ms) && (earliest === null || ms < earliest)) {
            earliest = ms;
        }
    }
    return earliest === null ? null : new Date(earliest).toISOString();
}
