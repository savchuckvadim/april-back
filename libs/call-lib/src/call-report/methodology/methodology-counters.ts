import type {
    CheckpointResult,
    MethodologyOutcome,
} from './methodology-result.types';

/**
 * Счётчики пунктов в итоге методики — вынесены из methodology-evaluate по
 * лимиту файла. Чистые функции.
 */

/** Счётчики пунктов в итоге методики. */
export type CheckpointCounters = Pick<
    MethodologyOutcome,
    | 'checkpointsDone'
    | 'checkpointsTotal'
    | 'errorsFound'
    | 'errorsChecked'
    | 'checkpointsDisputed'
>;

/**
 * Пункт входит в счёт: обязательный, применимый и с известным вердиктом.
 * Спорный пункт — «не знаем» (правка ревью 02.12.2026): не засчитывается и
 * не штрафует, одинаково у проверок и у ошибок.
 */
const isCounted = (result: CheckpointResult): boolean =>
    result.mandatory &&
    result.status !== 'not_applicable' &&
    result.disputed !== true;

/**
 * Счётчики пунктов: доля выполнения — только проверки (обязательные
 * применимые); ошибки — свои счётчики «допущено / проверено» по
 * обязательным, и только когда у типа звонка есть пункты-ошибки. Спорный
 * пункт ни в «выполнено / применимо», ни в «допущено / проверено» не
 * входит — только в число спорных (оно есть, только когда спорные есть).
 */
export function checkpointCounters(
    checkpoints: readonly CheckpointResult[],
): CheckpointCounters {
    const counted = checkpoints.filter(isCounted);
    const checks = counted.filter(result => result.kind !== 'error');
    const disputed = checkpoints.filter(
        result => result.disputed === true,
    ).length;
    const counters: CheckpointCounters = {
        checkpointsDone: checks.filter(result => result.status === 'done')
            .length,
        checkpointsTotal: checks.length,
        ...(disputed > 0 ? { checkpointsDisputed: disputed } : {}),
    };
    if (!checkpoints.some(result => result.kind === 'error')) return counters;
    const errors = counted.filter(result => result.kind === 'error');
    return {
        ...counters,
        errorsFound: errors.filter(result => result.status === 'done').length,
        errorsChecked: errors.length,
    };
}
