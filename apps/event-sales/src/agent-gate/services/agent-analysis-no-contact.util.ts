import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_OUTCOME_NO_CONTACT,
    CALL_REPORT_OUTCOME_POSTPONED,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';

/**
 * «Без содержательного контакта» при состоявшемся разговоре по существу
 * (прод 08.12.2026, показ на 20 минут с названными ценами: собеседник не
 * принимает решение сам, и модель поставила исход «до того, кто решает, не
 * дошли»). Показ был или цену обсуждали — разговор по существу состоялся,
 * исход «без контакта» не держится: он становится «отложено без даты», а
 * дальше обычные правила по следующему шагу (agent-analysis-outcome.util,
 * agent-analysis-agreed-step.util) поднимают его до «продвинут» или
 * «перезвон с датой», если шаг назначен.
 *
 * Названная мимоходом сумма без разговора о цене признаком не считается:
 * её можно назвать и секретарю. Прочие исходы не трогаются. Чистая функция:
 * исходный dto не мутируется, повторный вызов ничего не меняет.
 */

type TalkFacts = Pick<
    AgentCallAnalysisDto,
    'presentationDone' | 'priceDiscussed'
>;

/** Разговор по существу состоялся: показ был или цену обсуждали. */
export function isSubstantiveTalk(dto: TalkFacts): boolean {
    return dto.presentationDone === true || dto.priceDiscussed === true;
}

export function reconcileNoContactOutcome(
    transcriptionId: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (dto.outcome !== CALL_REPORT_OUTCOME_NO_CONTACT) return dto;
    if (!isSubstantiveTalk(dto)) return dto;
    const reason =
        dto.presentationDone === true ? 'показ был' : 'цену обсуждали';
    logger.log(
        `Консистентность: исход ${dto.outcome} → ${CALL_REPORT_OUTCOME_POSTPONED} — ` +
            `${reason}, разговор по существу состоялся (transcription ${transcriptionId})`,
    );
    return { ...dto, outcome: CALL_REPORT_OUTCOME_POSTPONED };
}
