import { evaluateMethodologyGoal } from './methodology-goal';
import type {
    CheckpointResult,
    MethodologyOutcome,
} from './methodology-result.types';
import type { Methodology, MethodologyCheckpoint } from './methodology.types';

/**
 * Раскладка «от цели» в итоге методики (03.12.2026): группа и бейдж пунктов,
 * названия групп и блок цели. Пишется, только когда у методики заведены
 * цели или названия групп. Методика без них — встроенный «Полянский»,
 * методики с `group` для раздельных запросов и с `badge` для фильтров —
 * получает итог прежним до ключа. Чистые функции.
 */

/** У методики есть раскладка: заведены цели или названия групп. */
export const methodologyHasLayout = (
    methodology: Pick<Methodology, 'goals' | 'groupTitles'>,
): boolean =>
    (methodology.goals?.length ?? 0) > 0 ||
    Object.keys(methodology.groupTitles ?? {}).length > 0;

/** Группа и бейдж пункта из конфига — только заданные. */
function withLayoutFields(
    result: CheckpointResult,
    config: MethodologyCheckpoint | undefined,
): CheckpointResult {
    return {
        ...result,
        ...(config?.group !== undefined ? { group: config.group } : {}),
        ...(config?.badge !== undefined ? { badge: config.badge } : {}),
    };
}

/** Названия только тех групп, чьи пункты вошли в итог; нет — undefined. */
function groupTitlesOf(
    titles: Record<string, string> | undefined,
    checkpoints: readonly CheckpointResult[],
): Record<string, string> | undefined {
    if (titles === undefined) return undefined;
    const used = new Set(
        checkpoints
            .map(checkpoint => checkpoint.group)
            .filter((group): group is string => group !== undefined),
    );
    const entries = Object.entries(titles).filter(([code]) => used.has(code));
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * Итог методики с раскладкой: пункты с группой и бейджем, названия групп,
 * блок цели типа звонка. Методика без раскладки — итог как есть.
 */
export function withMethodologyLayout(
    methodology: Methodology,
    callType: string | null,
    outcome: MethodologyOutcome,
): MethodologyOutcome {
    if (!methodologyHasLayout(methodology)) return outcome;
    const configs = new Map(
        methodology.checkpoints.map(checkpoint => [
            checkpoint.code,
            checkpoint,
        ]),
    );
    const checkpoints = outcome.checkpoints.map(result =>
        withLayoutFields(result, configs.get(result.code)),
    );
    const groupTitles = groupTitlesOf(methodology.groupTitles, checkpoints);
    const goal = evaluateMethodologyGoal(
        methodology,
        callType,
        outcome.checkpoints,
    );
    return {
        ...outcome,
        checkpoints,
        ...(groupTitles !== undefined ? { groupTitles } : {}),
        ...(goal !== null ? { goal } : {}),
    };
}
