import type { CheckpointResult } from './methodology-result.types';

/**
 * «Вердикт пункта неизвестен» — общий признак расчёта методики. Вынесен из
 * methodology-checkpoints, чтобы его делили расчёт пунктов, взаимоисключение
 * и применимость без круговых импортов. Чистые функции.
 */

/**
 * Вердикт пункта неизвестен: спорный «выполнен» (проверка вердиктов),
 * спорный по фактам разбора «выполнен» или «пропущен» (facts_conflict,
 * 07.12.2026; прочие причины ставятся только «выполнен» —
 * methodology-model-results), пункт не проверен из-за сбоя запроса группы, правило не оценено из-за
 * спорного пункта или ответы модели по пункту разошлись (голосование).
 * Такой пункт не штрафует и не засчитывается (правки ревью 02.12.2026):
 * условия на нём не выполняются — ни checkpoint_done, ни checkpoint_missed,
 * ограничители по нему не срабатывают, а пункт-правило, зависящий от него,
 * — «не применимо» со своей пометкой.
 */
export const isVerdictUnknown = (
    result: Pick<
        CheckpointResult,
        'disputed' | 'unchecked' | 'dependsOnDisputed' | 'unstable'
    >,
): boolean =>
    result.disputed === true ||
    result.unchecked === true ||
    result.dependsOnDisputed === true ||
    result.unstable === true;

/** Пункт «сделан»: статус done при известном вердикте. */
export const isKnownDone = (result: CheckpointResult | undefined): boolean =>
    result !== undefined &&
    !isVerdictUnknown(result) &&
    result.status === 'done';

/** Пункт «не сделан»: статус missed или not_applicable при известном вердикте. */
export const isKnownNotDone = (result: CheckpointResult | undefined): boolean =>
    result !== undefined &&
    !isVerdictUnknown(result) &&
    result.status !== 'done';
