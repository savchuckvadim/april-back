import { crmDateToPortalMs, isoToPortalMs } from '../../ork-history';

/** Тэг восстановленных элементов (поле «Тэг» + смысловая метка периода). */
export const SS_RESTORE_TAG = 'restored-ss-2026-08';

/** Окно матчинга «Состоялся» к дате закрытия задачи: ±2 дня. */
export const DONE_MATCH_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

/** Есть ли «Состоялся»-строка в окне ±2 дня от закрытия задачи. */
export const hasDoneInWindow = (
    taskClosedIso: string,
    doneDatesCrm: string[],
): boolean => {
    const closedMs = isoToPortalMs(taskClosedIso);
    if (closedMs === null) return false;
    return doneDatesCrm.some(value => {
        const doneMs = crmDateToPortalMs(value);
        return (
            doneMs !== null &&
            Math.abs(doneMs - closedMs) <= DONE_MATCH_WINDOW_MS
        );
    });
};
