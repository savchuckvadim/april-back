import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { conversationBlockOf } from './conversation-block.util';
import type { ConversationResolution } from './conversation-source.types';
import { addCompletionsUsage } from './conversation-usage.util';

/**
 * Разбор главной записи разговора из нескольких записей: к готовому разбору
 * добавляются состав разговора (его запишет приём в `user_result.conversation`)
 * и расход проверок «это продолжение?». Исходный разбор не меняется. Чистая
 * функция: без DI, Bitrix и Prisma.
 */
export function withConversation(
    dto: AgentCallAnalysisDto,
    resolution: ConversationResolution,
): AgentCallAnalysisDto {
    const conversation = conversationBlockOf(resolution);
    const usage = addCompletionsUsage(dto.usage, resolution.completions);

    return {
        ...dto,
        ...(conversation === null ? {} : { conversation }),
        ...(usage === undefined ? {} : { usage }),
    };
}
