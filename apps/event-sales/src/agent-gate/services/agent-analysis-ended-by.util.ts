import { Logger } from '@nestjs/common';
import { isCallReportEndedByCode } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';

/**
 * Признак «кто закончил разговор» (`endedBy`, focus-v3.9, 09.12.2026) при
 * приёме разбора: значение не из справочника (чужая строка, пустая строка,
 * число) → null — «обычное завершение», строка в журнал; поля нет — старый
 * разбор, dto тот же; код справочника и null — как есть. Страховки
 * прерванного разговора (agent-analysis-connection-lost.util) читают признак
 * уже чистым. Чистая идемпотентная функция: исходный dto не мутируется.
 */
export function normalizeEndedBy(
    where: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    const value: unknown = dto.endedBy;
    if (
        value === undefined ||
        value === null ||
        isCallReportEndedByCode(value)
    ) {
        return dto;
    }
    const shown =
        typeof value === 'string' ? `«${value}»` : `(${typeof value})`;
    logger.log(
        `endedBy ${shown} не из справочника — сброшен в null, ` +
            `обычное завершение (${where})`,
    );
    return { ...dto, endedBy: null };
}
