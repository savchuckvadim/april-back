import {
    pickActiveAnalysis,
    CALL_CLASSIFY_TYPE,
    type AiEntityDto,
    type AiService,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { manualCallTypeField, manualCallTypeOf } from '@lib/sales-ai-analytics';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { buildAgentAnalysisRecord } from '../../agent-gate/services/agent-analysis-smart-input.mapper';
import type { AnalysisUsageColumns } from '../../agent-gate/services/agent-analysis-usage.util';

/**
 * Запись `agent-analysis`, которой разбор склеенного разговора заменяет
 * прежний одиночный разбор главной записи (образец — переразбор истории,
 * call-report-reanalyze.record). Чистые функции: без DI, Bitrix и Prisma.
 */

/**
 * Тип звонка по дешёвой классификации записи: у активной (последней)
 * записи классификации. Классификации нет или она пуста — null.
 */
export function classifierCallTypeOf(
    records: readonly AiEntityDto[],
): string | null {
    return pickActiveAnalysis(records, CALL_CLASSIFY_TYPE)?.result || null;
}

/**
 * Новая запись замены: раскладка та же, что у приёма (buildAgentAnalysisRecord),
 * поверх — `reanalysisOf` (id прежнего разбора), карточка и владелец
 * прежней записи (карточка и дело — главной записи, они те же). Поля карточки
 * ещё не переписаны, поэтому `in_report` = false: успешное переписывание
 * карточки ставит true, а сорвавшееся оставляет запись кандидатом на
 * дописывание полей.
 */
export function buildConversationReplacementRecord(input: {
    row: TranscriptionPipelineView;
    old: AiEntityDto;
    agentName: string;
    dto: AgentCallAnalysisDto;
    classifierCallType: string | null;
    usage: AnalysisUsageColumns;
}): Parameters<AiService['create']>[0] {
    const { row, old, agentName, dto, classifierCallType, usage } = input;
    const base = buildAgentAnalysisRecord({
        row,
        agentName,
        dto,
        classifierCallType,
        classifierMismatch:
            classifierCallType !== null && classifierCallType !== dto.callType,
        usage,
    });

    return {
        ...base,
        user_result: {
            ...(base.user_result as Record<string, unknown>),
            reanalysisOf: old.id,
            // Тип, заданный человеком при переразборе по списку, не теряется:
            // следующий переразбор возьмёт задание по нему.
            ...manualCallTypeField(manualCallTypeOf(old.user_result)),
        },
        report_item_id: old.report_item_id || undefined,
        in_report: false,
        activity_id: old.activity_id || base.activity_id,
        entity_type: old.entity_type || base.entity_type,
        entity_id: old.entity_id || base.entity_id,
        user_id: old.user_id || undefined,
    };
}
