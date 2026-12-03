import {
    parseAnalysisRulesTag,
    type PortalAnalysisRuleCode,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import type { AgentAnalysisVersionsDto } from '../dto/agent-analysis-request.dto';

/**
 * Метка правил разбора в версиях, присланных извне (ручка приёма разбора
 * внешнего агента, 03.12.2026): по ней страховка правил меняет разбор,
 * поэтому принимается только метка из известных правил, которые включены у
 * портала. Чистые функции без DI.
 */

/**
 * Почему метку правил нельзя принять; можно — null. `enabled` — правила,
 * включённые у портала.
 */
export function rulesTagRejection(
    rulesTag: string,
    enabled: readonly PortalAnalysisRuleCode[],
): string | null {
    const parsed = parseAnalysisRulesTag(rulesTag);
    if (parsed.unknown.length > 0) {
        return `неизвестные правила: ${parsed.unknown.join(', ')}`;
    }
    if (parsed.codes.length === 0) return 'в метке нет ни одного правила';
    const off = parsed.codes.filter(code => !enabled.includes(code));
    return off.length > 0
        ? `правила не включены у портала: ${off.join(', ')}`
        : null;
}

/** Версии разбора без метки правил (остальные поля как есть). */
export function versionsWithoutRules(
    versions: AgentAnalysisVersionsDto,
): AgentAnalysisVersionsDto {
    return {
        prompt: versions.prompt,
        rubric: versions.rubric,
        registry: versions.registry,
        attribution: versions.attribution,
        classifier: versions.classifier,
        ...(versions.methodology !== undefined
            ? { methodology: versions.methodology }
            : {}),
    };
}
