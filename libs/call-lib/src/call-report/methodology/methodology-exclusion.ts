import type { CheckpointResult } from './methodology-result.types';
import type { MethodologyCheckpoint } from './methodology.types';
import { isKnownDone } from './methodology-verdict';

/**
 * Взаимоисключение пунктов (`excludedBy`, 04.12.2026): модель иногда ставит
 * «сделано» двум пунктам, которые исключают друг друга («звонок за
 * решением» и ошибка «звонок по обратной связи»). Пункт с `excludedBy` не
 * может быть «сделан», когда найдена одна из перечисленных ошибок. Идёт
 * после проверки цитат и до применимости и правил кода. Методика без поля
 * — пункты как есть. Чистые функции.
 */

/**
 * Исключённый пункт: «не сделано» без цитаты и времени; признаки спора и
 * неустойчивости снимаются — вердикт известен. Голоса остаются.
 */
function excludedResultOf(
    result: CheckpointResult,
    error: string,
): CheckpointResult {
    const excluded: CheckpointResult = {
        ...result,
        status: 'missed',
        quote: null,
        startSec: null,
        endSec: null,
        excludedBy: error,
    };
    delete excluded.disputed;
    delete excluded.disputeReasons;
    delete excluded.unstable;
    return excluded;
}

/**
 * Пункты после взаимоисключения: «сделан» (в том числе спорный или
 * неустойчивый с этим статусом) при найденной ошибке из `excludedBy` —
 * статус done при известном вердикте — становится «не сделано» с кодом
 * первой по порядку конфига сработавшей ошибки. Пункт «не сделано» и
 * «неприменимо» не меняется; ошибка с неизвестным вердиктом не исключает.
 */
export function applyCheckpointExclusions(
    configs: readonly MethodologyCheckpoint[],
    results: readonly CheckpointResult[],
): CheckpointResult[] {
    const lists = new Map(
        configs.flatMap(checkpoint =>
            checkpoint.excludedBy === undefined
                ? []
                : [[checkpoint.code, checkpoint.excludedBy] as const],
        ),
    );
    if (lists.size === 0) return [...results];
    const byCode = new Map(results.map(result => [result.code, result]));
    return results.map(result => {
        const errors = lists.get(result.code);
        if (errors === undefined || result.status !== 'done') return result;
        const error = errors.find(code => isKnownDone(byCode.get(code)));
        return error === undefined ? result : excludedResultOf(result, error);
    });
}

/**
 * Пункты, чью цитату проверить не удалось, — без исключённых: их статус
 * теперь «не сделано», и цитата больше ничего не решает.
 */
export function withoutExcludedCodes(
    codes: readonly string[] | undefined,
    results: readonly CheckpointResult[],
): readonly string[] | undefined {
    if (codes === undefined) return undefined;
    const excluded = new Set(
        results
            .filter(result => result.excludedBy !== undefined)
            .map(result => result.code),
    );
    return excluded.size === 0
        ? codes
        : codes.filter(code => !excluded.has(code));
}
