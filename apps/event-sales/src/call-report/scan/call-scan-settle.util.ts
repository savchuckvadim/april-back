import type { VoximplantCallRow } from '../services/voximplant-calls.service';

const MS_IN_SECOND = 1000;
const MS_IN_MINUTE = 60_000;

/**
 * Звонок закончился слишком недавно (выдержка после конца звонка). В первые
 * минуты портал отдаёт вместо записи заглушку, поэтому звонок берётся не
 * раньше, чем через `settleMinutes` после окончания; пропущенный не теряется
 * — его возьмёт следующий обход.
 *
 * Чистая функция по полям строки телефонии: конец звонка = начало +
 * длительность. 0 минут — выдержки нет. Нет начала или оно не читается —
 * судить нельзя, звонок не считается свежим (берётся как раньше).
 */
export function isTooFreshCall(
    row: Pick<VoximplantCallRow, 'CALL_START_DATE' | 'CALL_DURATION'>,
    settleMinutes: number,
    now: Date,
): boolean {
    if (settleMinutes <= 0) return false;
    const startMs = Date.parse(row.CALL_START_DATE ?? '');
    if (!Number.isFinite(startMs)) return false;
    const duration = Number(row.CALL_DURATION ?? 0);
    const durationMs =
        Number.isFinite(duration) && duration > 0 ? duration * MS_IN_SECOND : 0;
    return startMs + durationMs > now.getTime() - settleMinutes * MS_IN_MINUTE;
}
