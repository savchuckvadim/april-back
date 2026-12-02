import {
    analysisRulesTagOf,
    PORTAL_ANALYSIS_RULE_CODES,
    type PortalAnalysisRuleCode,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import {
    ANALYSIS_RULE_SPECS,
    type AnalysisRuleSpec,
} from './analysis-rules.registry';

/**
 * Правила разбора портала в задании модели (02.12.2026): блоки включённых
 * правил и метка набора для версий разбора. Нет правил — пустые строки и
 * null: задание и версии побайтно прежние. Чистые функции без DI.
 */

/** Набор правил портала; null/undefined — правил нет (старые настройки). */
export type AnalysisRulesInput =
    | readonly PortalAnalysisRuleCode[]
    | null
    | undefined;

/** Описания включённых правил в порядке перечня. */
function enabledSpecs(rules: AnalysisRulesInput): AnalysisRuleSpec[] {
    const enabled: readonly PortalAnalysisRuleCode[] = rules ?? [];
    return PORTAL_ANALYSIS_RULE_CODES.filter(code =>
        enabled.includes(code),
    ).map(code => ANALYSIS_RULE_SPECS[code]);
}

/**
 * Метка набора правил для `versions.rules` и сохранённых проходов:
 * «имя@версия» через запятую в порядке перечня; правил нет — null.
 */
export function analysisRulesTagFor(rules: AnalysisRulesInput): string | null {
    return analysisRulesTagOf(rules, code => ANALYSIS_RULE_SPECS[code].version);
}

/**
 * Блок правил портала для задания разбора звонка типа `callType`: блоки
 * включённых правил, которые действуют на этот тип, в порядке перечня. Тип
 * не задан или правил для него нет — пустая строка.
 */
export function renderAnalysisRulesBlock(
    rules: AnalysisRulesInput,
    callType: string | null,
): string {
    if (!callType) return '';
    return enabledSpecs(rules)
        .filter(spec =>
            (spec.callTypes as readonly string[]).includes(callType),
        )
        .map(spec => spec.block)
        .join('');
}

/**
 * Блок правил портала для инструкции классификатора: тип звонка ещё не
 * известен, поэтому — блоки классификатора всех включённых правил. Нет —
 * пустая строка.
 */
export function renderAnalysisRulesClassifyBlock(
    rules: AnalysisRulesInput,
): string {
    return enabledSpecs(rules)
        .map(spec => spec.classifyBlock)
        .join('');
}
