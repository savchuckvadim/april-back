import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_ADVANCING_NEXT_STEP_KINDS,
    CALL_REPORT_OUTCOME_ADVANCED,
    CALL_REPORT_OUTCOME_CALLBACK_DATED,
    CALL_REPORT_OUTCOME_POSTPONED,
    isAgreedStepInTask,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { analysisRulesTagOfDto } from './agent-analysis-rules.util';

/**
 * Правило портала «итоги — только договорённость и предложение»
 * (agreed_step, 07.12.2026) после модели — поправки согласованности исхода
 * со следующим шагом сверх базового правила (agent-analysis-outcome.util):
 * - шаг назначен (`nextStep.set === true`), вид продвигающий (показ,
 *   доступ, КП, счёт), а исход «перезвон с датой» — «продвинут» (живой
 *   звонок 07.12.2026: показ «с 13:00 до 14:00» и «Перезвон с датой», а
 *   руководитель клиента считает это «назначена демонстрация»); созвон,
 *   «другое», вид не задан — без изменений;
 * - зеркало: шаг НЕ назначен (`nextStep.set === false`), а исход
 *   «продвинут» или «перезвон с датой» — «отложено без даты» (по правилу
 *   шаг — только обоюдная договорённость).
 * Прочие исходы не трогаются.
 *
 * Действует ТОЛЬКО на разбор с меткой правила (`versions.rules` /
 * `rulesTag`): портал без правила и старые разборы не меняются. Порядок:
 * базовое правило («отложено» при назначенном шаге) → продвигающий шаг →
 * зеркало; они не пересекаются (исход «отложено» / «перезвон» при
 * `set === true`, `set === false`). Чистая функция: исходный dto не
 * мутируется, повторный вызов ничего не меняет.
 */

const HELD_ONLY_WITH_STEP: ReadonlySet<string> = new Set([
    CALL_REPORT_OUTCOME_ADVANCED,
    CALL_REPORT_OUTCOME_CALLBACK_DATED,
]);

const ADVANCING: ReadonlySet<string> = new Set(
    CALL_REPORT_ADVANCING_NEXT_STEP_KINDS,
);

/** Назначен продвигающий шаг, а исход — «перезвон с датой»: «продвинут». */
function advanceAgreedStep(
    transcriptionId: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    const step = dto.nextStep;
    if (step?.set !== true || !step.kind || !ADVANCING.has(step.kind)) {
        return dto;
    }
    if (dto.outcome !== CALL_REPORT_OUTCOME_CALLBACK_DATED) return dto;
    logger.log(
        `Правило agreed-step: исход ${dto.outcome} → ${CALL_REPORT_OUTCOME_ADVANCED} — ` +
            `шаг назначен, вид ${step.kind} (transcription ${transcriptionId})`,
    );
    return { ...dto, outcome: CALL_REPORT_OUTCOME_ADVANCED };
}

/** Шаг не назначен, а исход «продвинут» / «перезвон с датой»: «отложено». */
function postponeUnagreedStep(
    transcriptionId: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (dto.nextStep?.set !== false) return dto;
    if (!dto.outcome || !HELD_ONLY_WITH_STEP.has(dto.outcome)) return dto;
    logger.log(
        `Правило agreed-step: исход ${dto.outcome} → ${CALL_REPORT_OUTCOME_POSTPONED} — ` +
            `шаг не назначен (transcription ${transcriptionId})`,
    );
    return { ...dto, outcome: CALL_REPORT_OUTCOME_POSTPONED };
}

export function reconcileAgreedStepOutcome(
    transcriptionId: string,
    dto: AgentCallAnalysisDto,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (!isAgreedStepInTask(analysisRulesTagOfDto(dto))) return dto;
    return postponeUnagreedStep(
        transcriptionId,
        advanceAgreedStep(transcriptionId, dto, logger),
        logger,
    );
}
