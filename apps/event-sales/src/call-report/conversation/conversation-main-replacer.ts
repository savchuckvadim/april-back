import type { Logger } from '@nestjs/common';
import {
    AI_RECORD_SUPERSEDED_STATUS,
    type AiEntityDto,
    type AiService,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import type { AgentAnalysisResponseDto } from '../../agent-gate/dto/agent-response.dto';
import type { AnalysisEvidenceSource } from '../../agent-gate/services/agent-analysis-intake.types';
import { prepareAgentAnalysis } from '../../agent-gate/services/agent-analysis-prepare.util';
import type {
    AgentAnalysisRewriteOutcome,
    AgentAnalysisSmartRewriteService,
} from '../../agent-gate/services/agent-analysis-smart-rewrite.service';
import {
    analysisUsageColumns,
    type AnalysisUsageColumns,
} from '../../agent-gate/services/agent-analysis-usage.util';
import type { LlmPriceResolverService } from '../../agent-gate/services/llm-price-resolver.service';
import {
    buildConversationReplacementRecord,
    classifierCallTypeOf,
} from './conversation-replacement.record';

/** Что нужно замене разбора главной записи. */
export interface MainReplacement {
    /** Строка главной записи (из сборки разговора). */
    row: TranscriptionPipelineView;
    agentName: string;
    /** Разбор по склеенной расшифровке: с составом разговора и расходом проверок. */
    dto: AgentCallAnalysisDto;
    /** Сегменты и длительность всего разговора — для сверки цитат. */
    source: AnalysisEvidenceSource;
    /** Прежний действующий одиночный разбор главной записи. */
    old: AiEntityDto;
    /** Все записи `ais` главной записи (по ним берётся тип классификатора). */
    records: readonly AiEntityDto[];
}

/**
 * Замена прежнего разбора главной записи разбором склеенного разговора — по
 * образцу догона разбора (repairOne): новая запись `agent-analysis`
 * (`reanalysisOf` = id прежней; карточка и дело те же), прежняя получает
 * статус `superseded`, карточка Битрикса переписывается. Не `@Injectable`:
 * состояния на звонок нет, хранилище, переписыватель карточки и цена токенов
 * приходят из сервиса, который его создаёт; Битрикс внутри переписывателя
 * берётся у PBXService на вызов.
 */
export class ConversationMainReplacer {
    constructor(
        private readonly ai: AiService,
        private readonly rewrite: AgentAnalysisSmartRewriteService,
        private readonly llmPrice: LlmPriceResolverService,
        private readonly logger: Logger,
    ) {}

    async replace(input: MainReplacement): Promise<AgentAnalysisResponseDto> {
        const { row, agentName, source, old } = input;
        const dto = prepareAgentAnalysis(
            row.id,
            agentName,
            input.dto,
            source.durationSec,
            this.logger,
            source.segments,
        );
        const created = await this.ai.create(
            buildConversationReplacementRecord({
                row,
                old,
                agentName,
                dto,
                classifierCallType: classifierCallTypeOf(input.records),
                usage: await this.usageColumns(row.domain as string, dto),
            }),
        );
        await this.ai.update(old.id, { status: AI_RECORD_SUPERSEDED_STATUS });
        const card = await this.rewriteCard(created, source);
        this.logger.log(
            `Разбор записи ${row.id} заменён разбором разговора: ais ${old.id} → ${created.id}; карточка — ${card?.kind ?? 'не переписана'}`,
        );
        const itemId =
            card?.kind === 'written'
                ? card.itemId
                : Number(old.report_item_id) || null;

        return {
            aiId: created.id,
            smartItemId: itemId,
            smartInstalled: card?.kind !== 'smartMissing',
        };
    }

    /** Колонки расхода по цене портала; разбор без учёта токенов — пусто. */
    private async usageColumns(
        domain: string,
        dto: AgentCallAnalysisDto,
    ): Promise<AnalysisUsageColumns> {
        if (!dto.usage) return {};

        return analysisUsageColumns(
            dto.usage,
            await this.llmPrice.resolvePricing(domain),
        );
    }

    /**
     * Карточка Битрикса переписывается по новой записи. Сбой не отменяет
     * замену: запись остаётся кандидатом на дописывание полей (in_report = false).
     */
    private async rewriteCard(
        created: AiEntityDto,
        source: AnalysisEvidenceSource,
    ): Promise<AgentAnalysisRewriteOutcome | null> {
        try {
            return await this.rewrite.rewrite(
                {
                    id: created.id,
                    transcription_id: created.transcription_id || null,
                    user_result: created.user_result as unknown,
                    provider: created.provider || null,
                },
                source,
            );
        } catch (error) {
            this.logger.warn(
                `Карточка записи ${created.transcription_id} не переписана после замены разбора: ${(error as Error).message}`,
            );

            return null;
        }
    }
}
