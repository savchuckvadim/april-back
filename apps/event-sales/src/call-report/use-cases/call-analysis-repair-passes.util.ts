import { readSpeakerLabelsMark } from '../../agent-gate/services/agent-analysis-speaker-mark.util';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import type { CallAnalysisRerunOutcome } from '../services/call-analysis-rerun.service';
import type { EffectiveCallReportSettings } from '../services/call-report-settings.service';
import type { SpeakerLabelsSettings } from '../speaker-labels/speaker-labels-row.util';
import {
    parseStoredFocusPasses,
    storedFocusPassCount,
    storedPassesMatchRules,
    usableStoredFocusPasses,
    withFocusPasses,
    withoutFocusPasses,
    type StoredFocusPasses,
} from '../services/call-focus-stored.util';

/**
 * Сохранённые проходы догона — какие брать в попытку и что сохранить после
 * неполной: чистые функции, без DI и без базы.
 */

/**
 * Настройки портала, которые нужны догону неполного разбора: подписи
 * говорящих и модель — повторному прогону, правила разбора — проверке
 * сохранённых проходов.
 */
export type RepairSettings = SpeakerLabelsSettings &
    Pick<EffectiveCallReportSettings, 'analysisRules'>;

/** Сохранённые проходы для попытки догона и почему их нет. */
export interface RepairStoredPasses {
    /** Годные проходы: текущий промпт и тот же набор правил; нет — разбор целиком. */
    stored?: StoredFocusPasses;
    /**
     * Сохранённые есть, но шли с другим набором правил разбора портала:
     * неполная попытка заменит их своими проходами независимо от числа
     * (как при расхождении подписей), иначе каждый догон снова отбрасывал
     * бы их и разбирал звонок целиком.
     */
    droppedByRules: boolean;
}

/**
 * Какие сохранённые проходы брать в попытку догона: получены текущим
 * промптом и тем же набором правил разбора портала (`rulesTag`; null —
 * правил нет). Проходы без метки правил на портале без правил годятся, как
 * раньше.
 */
export function storedForRepair(
    kept: StoredFocusPasses | null,
    rulesTag: string | null,
): RepairStoredPasses {
    return {
        ...(usableStoredFocusPasses(kept, CALL_REPORT_PROMPT_VERSION, rulesTag)
            ? { stored: kept }
            : {}),
        droppedByRules:
            kept !== null && !storedPassesMatchRules(kept, rulesTag),
    };
}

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
