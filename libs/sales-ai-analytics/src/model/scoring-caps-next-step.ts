import type { AiScoringCapRule } from '../settings/ai-settings.types';
import { isNextStepUnknown, type NextStepSignalRow } from './next-step-known';
import { parseCapCondition } from './scoring-caps';

/**
 * Потолки оценок и следующий шаг при обрыве связи. Если шаг в оборванном
 * связью разговоре не назначен или без даты, он «неизвестен»
 * (next-step-known): правило потолка по факту шага («nextStep.set = false»,
 * «nextStep.date = null») к такому звонку не применяется — менеджера не
 * режут за шаг, до которого разговор мог не дойти. Чистая функция.
 */

/** Факты следующего шага, по которым РОП пишет условие правила. */
const NEXT_STEP_SCORING_FACTS: ReadonlySet<string> = new Set([
    'nextStep.set',
    'nextStep.date',
]);

/**
 * Правила потолков, применимые к звонку. Шаг известен — тот же массив
 * правил (ссылка не меняется). Шаг неизвестен — правила по фактам шага
 * убраны: ни потолка, ни пометки «правило не применилось». Нечитаемое
 * условие остаётся — его причина попадёт в skipped, как раньше.
 */
export function scoringCapRulesFor(
    rules: readonly AiScoringCapRule[],
    row: NextStepSignalRow,
): readonly AiScoringCapRule[] {
    if (!isNextStepUnknown(row)) return rules;

    return rules.filter(rule => {
        const condition = parseCapCondition(rule.condition);

        return (
            condition === null || !NEXT_STEP_SCORING_FACTS.has(condition.fact)
        );
    });
}
