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

/** Выполнен и вердикт не оспорен: спорный «выполнен» выполненным не считается. */
const isCountedDone = (result: CheckpointResult): boolean =>
    result.status === 'done' && result.disputed !== true;

/**
 * Счётчики пунктов: доля выполнения — только проверки (обязательные
 * применимые); ошибки — свои счётчики «допущено / проверено» по
 * обязательным, и только когда у типа звонка есть пункты-ошибки. Спорный
 * пункт остаётся в «применимо» и «проверено», но не в «выполнено» и не в
 * «допущено»; число спорных — только когда они есть.
 */
export function checkpointCounters(
    checkpoints: readonly CheckpointResult[],
): CheckpointCounters {
    const applicable = checkpoints.filter(
        result => result.mandatory && result.status !== 'not_applicable',
    );
    const checks = applicable.filter(result => result.kind !== 'error');
    const disputed = checkpoints.filter(
        result => result.disputed === true,
    ).length;
    const counters: CheckpointCounters = {
        checkpointsDone: checks.filter(isCountedDone).length,
        checkpointsTotal: checks.length,
        ...(disputed > 0 ? { checkpointsDisputed: disputed } : {}),
    };
    if (!checkpoints.some(result => result.kind === 'error')) return counters;
    const errors = applicable.filter(result => result.kind === 'error');
    return {
        ...counters,
        errorsFound: errors.filter(isCountedDone).length,
        errorsChecked: errors.length,
    };
}
