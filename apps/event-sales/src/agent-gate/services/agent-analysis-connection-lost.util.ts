import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_CONNECTION_LOST_UNREACHED_SECTIONS,
    CALL_REPORT_RISK_FLAG_DOOR_CLOSED,
    isCallCutShort,
    isCallCutShortBeforeResult,
    isConnectionLostReported,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    AgentCallAnalysisDto,
    AgentSectionAnalysisDto,
} from '../dto/agent-analysis-request.dto';

/**
 * Прерванный разговор — не вина менеджера (решения владельца 26.11.2026 —
 * обрыв связи, 09.12.2026 — клиент сам закончил разговор по своим
 * обстоятельствам, признак `endedBy`). Модель может не послушаться правила
 * из задания, поэтому код страхует разбор при приёме и в фокус-разборе (до
 * ограничителей методики) одним предикатом с остальными читателями
 * (isCallCutShort, portal-lib):
 * - прервано до результата (исход «связь прервалась» либо клиент закончил
 *   разговор без договорённости и без отказа — isCallCutShortBeforeResult):
 *   закрытие и работа с отказом — недостижимые этапы, актуальность 0 без
 *   оценки и советов. Успел менеджер при словах клиента зафиксировать дату
 *   («перезвон с датой») или шаг — закрытие состоялось и оценивается;
 * - разговор прерван (обрыв — исход ИЛИ сбой — либо завершение клиентом):
 *   флаг «не оставил дверь открытой» снимается вместе с доказательством —
 *   возможности оставить дверь открытой не было.
 * `where` — чей разбор, для журнала: «transcription N» при приёме и
 * «Фокус-разбор (портал)» в фокус-разборе, где номера расшифровки ещё нет.
 * Итоговая оценка здесь не пересчитывается. Чистые идемпотентные функции:
 * исходный dto не мутируется, повторный вызов ничего не меняет.
 */

const UNREACHED: ReadonlySet<string> = new Set(
    CALL_REPORT_CONNECTION_LOST_UNREACHED_SECTIONS,
);

const isLiveUnreached = (section: AgentSectionAnalysisDto): boolean =>
    UNREACHED.has(section.section) && section.relevance > 0;

/** Подпись причины в журнале: обрыв связи или завершение разговора клиентом. */
const cutShortLabel = (dto: AgentCallAnalysisDto): string =>
    isConnectionLostReported(dto)
        ? 'Обрыв связи'
        : 'Клиент закончил разговор по своим обстоятельствам';

/**
 * Раздел, которого разговор не достиг: актуальность 0, без оценки, текстов,
 * советов и цитаты — так выглядит недостижимый этап, о котором модель
 * следовала заданию («relevance 0 — БЕЗ оценки и БЕЗ советов»).
 */
const unreachedOf = (
    section: AgentSectionAnalysisDto,
): AgentSectionAnalysisDto => ({
    section: section.section,
    relevance: 0,
});

/**
 * Случай А — разговор прерван до результата: актуальные закрытие и работа с
 * отказом становятся неактуальными. Строка в журнал на каждый раздел.
 */
export function neutralizeUnreachedSections(
    where: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (
        !isCallCutShortBeforeResult(dto) ||
        !dto.sections?.some(isLiveUnreached)
    ) {
        return dto;
    }
    const label = cutShortLabel(dto);
    const sections = dto.sections.map(section => {
        if (!isLiveUnreached(section)) return section;
        logger.log(
            `${label}: раздел ${section.section} (актуальность ${section.relevance}) ` +
                `стал неактуальным — разговор до него не дошёл (${where})`,
        );
        return unreachedOf(section);
    });
    return { ...dto, sections };
}

/**
 * Случай Б — разговор прерван (обрыв связи или завершение клиентом): флаг
 * «не оставил дверь открытой» и его доказательство снимаются. Строка в журнал.
 */
export function dropDoorClosedFlag(
    where: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (!isCallCutShort(dto)) return dto;
    const isDoor = (flag: string): boolean =>
        flag === CALL_REPORT_RISK_FLAG_DOOR_CLOSED;
    const hasFlag = dto.riskFlags?.some(isDoor) === true;
    const hasEvidence = dto.riskEvidence?.some(item => isDoor(item.flag));
    if (!hasFlag && !hasEvidence) return dto;
    logger.log(
        `${cutShortLabel(dto)}: флаг ${CALL_REPORT_RISK_FLAG_DOOR_CLOSED} снят — ` +
            `оставить дверь открытой было нельзя (${where})`,
    );
    return {
        ...dto,
        ...(dto.riskFlags
            ? { riskFlags: dto.riskFlags.filter(flag => !isDoor(flag)) }
            : {}),
        ...(dto.riskEvidence
            ? {
                  riskEvidence: dto.riskEvidence.filter(
                      item => !isDoor(item.flag),
                  ),
              }
            : {}),
    };
}

/** Все правила прерванного разговора за один шаг — так их зовут и приём, и фокус-разбор. */
export function applyConnectionLostRules(
    where: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    return dropDoorClosedFlag(
        where,
        neutralizeUnreachedSections(where, dto, logger),
        logger,
    );
}
