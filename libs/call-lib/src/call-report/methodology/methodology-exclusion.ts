import { statusUnderConnectionLost } from './methodology-connection-lost';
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
 * неустойчивости снимаются — вердикт известен. Голоса остаются. Страховка
 * обрыва связи сильнее: пункт о конце разговора при обрыве «не сделано» не
 * получает — он «не применимо», без пометки взаимоисключения.
 */
function excludedResultOf(
    result: CheckpointResult,
    config: MethodologyCheckpoint,
    error: string,
    connectionLost: boolean,
): CheckpointResult {
    const status = statusUnderConnectionLost(
        'missed',
        config.ending === true,
        connectionLost,
    );
    const excluded: CheckpointResult = {
        ...result,
        status,
        quote: null,
        startSec: null,
        endSec: null,
        ...(status === 'missed' ? { excludedBy: error } : {}),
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
 * первой по порядку конфига сработавшей ошибки (при обрыве связи пункт о
 * конце разговора — «не применимо»). Пункт «не сделано» и «неприменимо» не
 * меняется; ошибка с неизвестным вердиктом не исключает.
 */
export function applyCheckpointExclusions(
    configs: readonly MethodologyCheckpoint[],
    results: readonly CheckpointResult[],
    connectionLost: boolean,
): CheckpointResult[] {
    const excluding = new Map(
        configs.flatMap(checkpoint =>
            checkpoint.excludedBy === undefined
                ? []
                : [[checkpoint.code, checkpoint] as const],
        ),
    );
    if (excluding.size === 0) return [...results];
    const byCode = new Map(results.map(result => [result.code, result]));
    return results.map(result => {
        const config = excluding.get(result.code);
        if (config === undefined || result.status !== 'done') return result;
        const error = config.excludedBy?.find(code =>
            isKnownDone(byCode.get(code)),
        );
        return error === undefined
            ? result
            : excludedResultOf(result, config, error, connectionLost);
    });
}

/**
 * Пункты, чью цитату проверить не удалось, — только те, что остались
 * «выполнен»: у исключённого пункта (теперь «не сделано» или «не
 * применимо») цитата больше ничего не решает. У методики без
 * взаимоисключения в списке и так только «выполнен» — список прежний.
 */
export function stillUncheckedQuotes(
    codes: readonly string[] | undefined,
    results: readonly CheckpointResult[],
): readonly string[] | undefined {
    if (codes === undefined) return undefined;
    const statuses = new Map(
        results.map(result => [result.code, result.status]),
    );
    return codes.filter(code => (statuses.get(code) ?? 'done') === 'done');
}
