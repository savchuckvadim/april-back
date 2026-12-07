import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_OUTCOME_ADVANCED,
    CALL_REPORT_OUTCOME_CALLBACK_DATED,
    CALL_REPORT_OUTCOME_POSTPONED,
    isAgreedStepInTask,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { analysisRulesTagOfDto } from './agent-analysis-rules.util';

/**
 * Правило портала «итоги — только договорённость и предложение»
 * (agreed_step, 07.12.2026) после модели — зеркало согласованности исхода
 * со следующим шагом (agent-analysis-outcome.util): по правилу шаг — только
 * обоюдная договорённость, поэтому при НЕ назначенном шаге
 * (`nextStep.set === false`) исход «продвинут» или «перезвон с датой» не
 * держится — «отложено без даты». Прочие исходы не трогаются.
 *
 * Действует ТОЛЬКО на разбор с меткой правила (`versions.rules` /
 * `rulesTag`): портал без правила и старые разборы не меняются. Идёт после
 * базового правила (шаг назначен + «отложено» → «продвинут» / «перезвон»);
 * они не пересекаются — одно смотрит на `set === true`, другое на
 * `set === false`. Чистая функция: исходный dto не мутируется, повторный
 * вызов ничего не меняет.
 */

const HELD_ONLY_WITH_STEP: ReadonlySet<string> = new Set([
    CALL_REPORT_OUTCOME_ADVANCED,
    CALL_REPORT_OUTCOME_CALLBACK_DATED,
]);

export function reconcileAgreedStepOutcome(
    transcriptionId: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (!isAgreedStepInTask(analysisRulesTagOfDto(dto))) return dto;
    if (dto.nextStep?.set !== false) return dto;
    if (!dto.outcome || !HELD_ONLY_WITH_STEP.has(dto.outcome)) return dto;
    logger.log(
        `Правило agreed-step: исход ${dto.outcome} → ${CALL_REPORT_OUTCOME_POSTPONED} — ` +
            `шаг не назначен (transcription ${transcriptionId})`,
    );
    return { ...dto, outcome: CALL_REPORT_OUTCOME_POSTPONED };
}
