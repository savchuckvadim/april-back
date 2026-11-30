import type { CallDurationBreakdown } from './call-catch-up.types';

const SECONDS_IN_MINUTE = 60;

/** Границы раскладки по длительности, секунд: 3, 10 и 25 минут. */
export const CALL_DURATION_BOUNDS_SEC = {
    short: 3 * SECONDS_IN_MINUTE,
    medium: 10 * SECONDS_IN_MINUTE,
    long: 25 * SECONDS_IN_MINUTE,
} as const;

/**
 * В какой группе по длительности звонок: до 3 минут, 3–10, 10–25, от 25.
 * Длительность — секунды из телефонии; нет числа — самая короткая группа.
 */
export function durationBucketOf(
    durationSec: number | undefined,
): keyof CallDurationBreakdown {
    const seconds =
        durationSec !== undefined && Number.isFinite(durationSec)
            ? durationSec
            : 0;
    if (seconds < CALL_DURATION_BOUNDS_SEC.short) return 'upTo3Min';
    if (seconds < CALL_DURATION_BOUNDS_SEC.medium) return 'from3to10Min';
    if (seconds < CALL_DURATION_BOUNDS_SEC.long) return 'from10to25Min';
    return 'from25Min';
}

/** Учесть звонок в раскладке (на месте). */
export function addToDurationBreakdown(
    breakdown: CallDurationBreakdown,
    durationSec: number | undefined,
): void {
    breakdown[durationBucketOf(durationSec)] += 1;
}
