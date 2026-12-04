import type { CheckpointResult } from './methodology-result.types';
import type { MethodologyApplicability } from './methodology-stability.types';
import type { MethodologyCheckpoint } from './methodology.types';
import {
    isKnownDone,
    isKnownNotDone,
    isVerdictUnknown,
} from './methodology-verdict';

/**
 * Применимость пункта, которую решает код (`applicable`, 04.12.2026): из
 * выводов, расходящихся с экспертом клиента и после голосования, две трети —
 * граница «не сделано / неприменимо», модель ошибается на ней устойчиво.
 * Где граница однозначно следует из статусов других пунктов, её ставит код.
 * Идёт после взаимоисключения (исключённый пункт для условий — «не сделан»)
 * и до правил кода. Методика без поля — пункты как есть. Чистые функции.
 */

/** Вывод условий: «неприменим», «обязателен» или нет вывода. */
type GateVerdict = 'not_applicable' | 'missed' | null;

type ResultsByCode = ReadonlyMap<string, CheckpointResult>;

/**
 * Вывод условий по пункту: «неприменим» — «не сделан» хотя бы один пункт
 * из onlyWhenDone или «сделан» хотя бы один из notWhenDone; «обязателен» —
 * не «неприменим», «сделаны» все пункты requiredWhenDone и ни у одного
 * пункта onlyWhenDone и notWhenDone вердикт не неизвестен (сомнение — в
 * пользу ответа модели); иначе вывода нет.
 */
function verdictOf(
    rules: MethodologyApplicability,
    byCode: ResultsByCode,
): GateVerdict {
    const only = rules.onlyWhenDone ?? [];
    const not = rules.notWhenDone ?? [];
    const required = rules.requiredWhenDone ?? [];
    const notDone = (code: string): boolean => isKnownNotDone(byCode.get(code));
    const done = (code: string): boolean => isKnownDone(byCode.get(code));
    if (only.some(notDone) || not.some(done)) return 'not_applicable';
    if (required.length === 0 || !required.every(done)) return null;
    const doubt = [...only, ...not].some(code => {
        const result = byCode.get(code);
        return result === undefined || isVerdictUnknown(result);
    });
    return doubt ? null : 'missed';
}

/**
 * Страховка обрыва связи сильнее условий: пункт о конце разговора при
 * обрыве («ending») условие обратно в «не сделано» не превращает — вывод
 * «обязателен» для него не действует; «неприменим» совпадает со страховкой.
 */
function verdictUnderConnectionLost(
    verdict: GateVerdict,
    config: MethodologyCheckpoint,
    connectionLost: boolean,
): GateVerdict {
    return verdict === 'missed' && connectionLost && config.ending === true
        ? null
        : verdict;
}

/**
 * Статус по выводу: «неприменимо» — без цитаты, времени и пометки
 * взаимоисключения; «не сделано» — цитата остаётся.
 */
function withGateStatus(
    result: CheckpointResult,
    status: Exclude<GateVerdict, null>,
): CheckpointResult {
    if (status === 'missed') return { ...result, status, gated: true };
    const gated: CheckpointResult = {
        ...result,
        status,
        quote: null,
        startSec: null,
        endSec: null,
        gated: true,
    };
    delete gated.excludedBy;
    return gated;
}

/**
 * Что вывод меняет у пункта: «сделан» и не проверенный из-за сбоя — не
 * меняются; неустойчивый без голосов «сделан» — статус по выводу, признак
 * неустойчивости снимается (голоса остаются), с голосом «сделан» — как
 * есть; остальной неизвестный вердикт — как есть; известный — только
 * правка «не сделано ↔ неприменимо», совпадение статуса ничего не меняет.
 */
function gatedResultOf(
    result: CheckpointResult,
    verdict: Exclude<GateVerdict, null>,
): CheckpointResult {
    if (result.status === 'done' || result.unchecked === true) return result;
    if (result.unstable === true) {
        if ((result.votes?.done ?? 0) > 0) return result;
        const settled = withGateStatus(result, verdict);
        delete settled.unstable;
        return settled;
    }
    if (isVerdictUnknown(result) || result.status === verdict) return result;
    return withGateStatus(result, verdict);
}

/**
 * Пункты после условий применимости. Выводы считаются по статусам до
 * шага — порядок пунктов внутри шага ни на что не влияет.
 */
export function applyCheckpointApplicability(
    configs: readonly MethodologyCheckpoint[],
    results: readonly CheckpointResult[],
    connectionLost: boolean,
): CheckpointResult[] {
    const gated = configs.filter(
        checkpoint => checkpoint.applicable !== undefined,
    );
    if (gated.length === 0) return [...results];
    const byCode: ResultsByCode = new Map(
        results.map(result => [result.code, result]),
    );
    const verdicts = new Map(
        gated.map(config => [
            config.code,
            verdictUnderConnectionLost(
                verdictOf(config.applicable ?? {}, byCode),
                config,
                connectionLost,
            ),
        ]),
    );
    return results.map(result => {
        const verdict = verdicts.get(result.code) ?? null;
        return verdict === null ? result : gatedResultOf(result, verdict);
    });
}
