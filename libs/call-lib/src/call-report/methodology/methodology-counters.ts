import type {
    CheckpointResult,
    MethodologyOutcome,
} from './methodology-result.types';
import { isVerdictUnknown } from './methodology-verdict';

/**
 * Счётчики пунктов в итоге методики — вынесены из methodology-evaluate по
 * лимиту файла. Считаются по готовым пунктам: после взаимоисключения,
 * применимости и правил кода. Чистые функции.
 */

/** Счётчики пунктов в итоге методики. */
export type CheckpointCounters = Pick<
    MethodologyOutcome,
    | 'checkpointsDone'
    | 'checkpointsTotal'
    | 'errorsFound'
    | 'errorsChecked'
    | 'checkpointsDisputed'
    | 'checkpointsUnstable'
>;

/**
 * Пункт входит в счёт: обязательный, применимый и с известным вердиктом.
 * Спорный или неустойчивый пункт — «не знаем» (правка ревью 02.12.2026):
 * не засчитывается и не штрафует, одинаково у проверок и у ошибок.
 */
const isCounted = (result: CheckpointResult): boolean =>
    result.mandatory &&
    result.status !== 'not_applicable' &&
    !isVerdictUnknown(result);

/** Сколько пунктов с признаком; ноль — поля нет. */
const countField = <K extends 'checkpointsDisputed' | 'checkpointsUnstable'>(
    key: K,
    count: number,
): Partial<Record<K, number>> =>
    count > 0 ? ({ [key]: count } as Partial<Record<K, number>>) : {};

/**
 * Счётчики пунктов: доля выполнения — только проверки (обязательные
 * применимые); ошибки — свои счётчики «допущено / проверено» по
 * обязательным, и только когда у типа звонка есть пункты-ошибки. Спорный
 * и неустойчивый пункт ни в «выполнено / применимо», ни в «допущено /
 * проверено» не входят — только в число спорных или неустойчивых (они
 * есть, только когда такие пункты есть).
 */
export function checkpointCounters(
    checkpoints: readonly CheckpointResult[],
): CheckpointCounters {
    const counted = checkpoints.filter(isCounted);
    const checks = counted.filter(result => result.kind !== 'error');
    const counters: CheckpointCounters = {
        checkpointsDone: checks.filter(result => result.status === 'done')
            .length,
        checkpointsTotal: checks.length,
        ...countField(
            'checkpointsDisputed',
            checkpoints.filter(result => result.disputed === true).length,
        ),
        ...countField(
            'checkpointsUnstable',
            checkpoints.filter(result => result.unstable === true).length,
        ),
    };
    if (!checkpoints.some(result => result.kind === 'error')) return counters;
    const errors = counted.filter(result => result.kind === 'error');
    return {
        ...counters,
        errorsFound: errors.filter(result => result.status === 'done').length,
        errorsChecked: errors.length,
    };
}
