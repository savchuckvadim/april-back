import { readSpeakerLabelsMark } from '../../agent-gate/services/agent-analysis-speaker-mark.util';
import type { CallAnalysisRerunOutcome } from '../services/call-analysis-rerun.service';
import {
    parseStoredFocusPasses,
    storedFocusPassCount,
    withFocusPasses,
    withoutFocusPasses,
    type StoredFocusPasses,
} from '../services/call-focus-stored.util';

/**
 * Сохранённые проходы после неполной попытки догона: чистые функции, без DI
 * и без базы.
 */

/** Что из итога попытки нужно решению. */
export type RepairAttempt = Pick<
    CallAnalysisRerunOutcome,
    'dto' | 'speakerLabels' | 'storedDropped'
>;

/**
 * Отметка подписей у проходов попытки. Нет отметки — проходы читаются по
 * метке записи-источника (так читаются проходы, которые записал сам
 * конвейер), поэтому:
 * - прогон шёл с подписями — `true`;
 * - без подписей, а запись помечена подписями — `false` (иначе метка записи
 *   выдала бы проходы за прогон с подписями);
 * - иначе отметки нет — как до разметки: с выключенной настройкой запись
 *   не меняется.
 */
function labelsFlagOf(
    labelled: boolean | undefined,
    sourceMarked: boolean,
): Pick<StoredFocusPasses, 'speakerLabels'> {
    if (labelled === true) return { speakerLabels: true };
    return labelled === false && sourceMarked ? { speakerLabels: false } : {};
}

/**
 * Новый `user_result` записи после неполной попытки; null — записывать
 * нечего. Удачные проходы попытки копятся, только если их больше
 * сохранённых. Сохранённые не подошли по подписям (`storedDropped`) — их
 * заменяет итог попытки независимо от числа (проходов нет — сохранённые
 * убираются): иначе каждый догон снова отбрасывал бы их и разбирал звонок
 * целиком.
 */
export function keptPassesUpdate(
    userResult: unknown,
    attempt: RepairAttempt,
    kept: StoredFocusPasses | null,
): unknown {
    const fresh = parseStoredFocusPasses(attempt.dto);
    if (!fresh) {
        return attempt.storedDropped && kept
            ? withoutFocusPasses(userResult)
            : null;
    }
    if (
        !attempt.storedDropped &&
        storedFocusPassCount(fresh) <= storedFocusPassCount(kept)
    ) {
        return null;
    }

    return withFocusPasses(userResult, {
        ...fresh,
        ...labelsFlagOf(
            attempt.speakerLabels,
            readSpeakerLabelsMark(userResult),
        ),
    });
}
