import { Injectable, Logger } from '@nestjs/common';
import { PortalAiSettingsService } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.service';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { applyColdSingleType } from './agent-analysis-cold-single.util';
import {
    rulesTagRejection,
    versionsWithoutRules,
} from './agent-analysis-rules-tag.util';

/**
 * Проверка метки правил разбора у разбора внешнего агента (03.12.2026):
 * `versions.rules` включает страховку правил, поэтому принимается, только
 * если состоит из известных правил, включённых у портала. Иначе метка
 * отбрасывается со строкой в журнал — разбор принимается без неё.
 * Настройки не прочитались — правил у портала нет (метка отбрасывается).
 *
 * Тот же набор правил портала задаёт и тип звонка такого разбора: при
 * правиле «один холодный звонок» тип call, названный внешним агентом, — это
 * cold (11.12.2026). `@Injectable` без bitrix-состояния.
 */
@Injectable()
export class AgentAnalysisRulesTagService {
    private readonly logger = new Logger(AgentAnalysisRulesTagService.name);

    constructor(private readonly settings: PortalAiSettingsService) {}

    /**
     * Разбор внешнего агента по правилам портала: тип звонка — с учётом
     * правила «один холодный звонок», метка правил — проверенная. Менять
     * нечего — тот же объект.
     */
    async external(
        domain: string,
        transcriptionId: string,
        dto: AgentCallAnalysisDto,
    ): Promise<AgentCallAnalysisDto> {
        const rules = await this.enabledRules(domain);
        return this.withCheckedTag(
            domain,
            transcriptionId,
            applyColdSingleType(
                `transcription ${transcriptionId}, ${domain}`,
                dto,
                rules,
                this.logger,
            ),
            rules,
        );
    }

    /** Разбор с проверенной меткой правил; метки нет — тот же объект. */
    async verified(
        domain: string,
        transcriptionId: string,
        dto: AgentCallAnalysisDto,
    ): Promise<AgentCallAnalysisDto> {
        if (!dto.versions?.rules) return dto;
        return this.withCheckedTag(
            domain,
            transcriptionId,
            dto,
            await this.enabledRules(domain),
        );
    }

    /**
     * Правила разбора, включённые у портала. Настройки не прочитались —
     * правил нет (строка в журнал).
     */
    async enabledRules(
        domain: string,
    ): Promise<readonly PortalAnalysisRuleCode[]> {
        try {
            return (
                (await this.settings.getByDomain(domain))?.analysisRules ?? []
            );
        } catch (error) {
            this.logger.warn(
                `Настройки AI портала ${domain} не прочитаны — правил нет: ${(error as Error).message}`,
            );
            return [];
        }
    }

    /** Метка правил разбора — только из правил `enabled`; иначе снимается. */
    private withCheckedTag(
        domain: string,
        transcriptionId: string,
        dto: AgentCallAnalysisDto,
        enabled: readonly PortalAnalysisRuleCode[],
    ): AgentCallAnalysisDto {
        const rulesTag = dto.versions?.rules;
        if (!dto.versions || !rulesTag) return dto;
        const reason = rulesTagRejection(rulesTag, enabled);
        if (reason === null) return dto;
        this.logger.warn(
            `Метка правил «${rulesTag}» разбора transcription ${transcriptionId} (${domain}) отброшена: ${reason}`,
        );
        return { ...dto, versions: versionsWithoutRules(dto.versions) };
    }
}
