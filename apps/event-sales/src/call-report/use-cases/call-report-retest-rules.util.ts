import { sameAnalysisRulesTag } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import type { AnalysisVersions } from '@lib/sales-ai-analytics';
import { rulesTagOf } from '../contracts/call-report-versions.const';

/**
 * Test-retest и правила разбора портала (03.12.2026): разбор и его повтор,
 * задание которых шло с разной меткой правил (например, оригинал до
 * включения правила, повтор — после), в согласие оценщика не идут —
 * расхождение было бы от задания, а не от модели; такие пары считаются
 * отдельно, как пары с разной разметкой говорящих. Чистые функции без DI.
 */

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Метка правил разбора записи ais (`versions.rules`); нет — null. */
export function recordRulesTagOf(userResult: unknown): string | null {
    if (!isObject(userResult) || !isObject(userResult.versions)) return null;
    const rules = userResult.versions.rules;
    return typeof rules === 'string' && rules !== '' ? rules : null;
}

/** Разбор и повтор шли с разной меткой правил разбора — пара несравнима. */
export function analysisRulesDiffer(
    originalUserResult: unknown,
    rerunUserResult: unknown,
): boolean {
    return !sameAnalysisRulesTag(
        recordRulesTagOf(originalUserResult),
        recordRulesTagOf(rerunUserResult),
    );
}

/**
 * Версии записи повтора: метка правил — из самого повтора (блок правила был
 * в его задании); без правил — версии прогона как есть.
 */
export function retestVersionsOf(
    versions: AnalysisVersions,
    rerun: { rulesTag?: string | null },
): AnalysisVersions {
    const rules = rulesTagOf(rerun);
    return rules ? { ...versions, rules } : versions;
}
