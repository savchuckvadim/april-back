import type { CallTypeRegistry } from '@lib/call-lib';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import { callTypeProfileWithRules } from '../../call-report/analysis-rules/analysis-rules.util';
import type { AgentCallTypeProfileDto } from '../dto/agent-response.dto';

/**
 * Профили типов звонков для внешнего агента — из реестра типов (встроенные +
 * переопределения/дополнения из базы знаний, включая клиентские), с
 * поправками включённых правил разбора портала («главное на этапе», норма
 * числа вопросов). Без правил профили — ровно из реестра.
 */
export function agentCallTypeProfilesOf(
    registry: CallTypeRegistry,
    rules: readonly PortalAnalysisRuleCode[],
): Record<string, AgentCallTypeProfileDto> {
    const profiles: Record<string, AgentCallTypeProfileDto> = {};
    for (const code of registry.codes) {
        const profile = callTypeProfileWithRules(
            rules,
            code,
            registry.types[code],
        );
        profiles[code] = {
            focus: profile.focus,
            sectionRelevance: { ...profile.sectionRelevance },
            talkRatioNorm: profile.talkRatioNorm,
            questionsNorm: profile.questionsNorm,
            knowledgeKind: profile.knowledgeKind,
        };
    }
    return profiles;
}
