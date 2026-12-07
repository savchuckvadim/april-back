import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_ADVANCING_NEXT_STEP_KINDS,
    CALL_REPORT_OUTCOME_ADVANCED,
    CALL_REPORT_OUTCOME_CALLBACK_DATED,
    CALL_REPORT_OUTCOME_POSTPONED,
    type CallReportOutcomeCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    AgentCallAnalysisDto,
    AgentNextStepDto,
} from '../dto/agent-analysis-request.dto';

/**
 * Исход разговора против следующего шага (прод 07.12.2026, звонок 5741):
 * «Отложено без даты» при назначенном шаге с датой или временем —
 * противоречие одной страницы. Исход «отложено» при назначенном шаге
 * правится кодом по виду шага: показ, доступ, КП, счёт — «продвинут» и без
 * даты (уточнение 07.12.2026: «КП на почту» без даты); созвон, «другое» или
 * вид не задан — «перезвон с датой», только если у шага есть дата или
 * время. Прочие исходы не трогаются. Чистая функция: исходный dto не
 * мутируется, повторный вызов ничего не меняет.
 */

const ADVANCING: ReadonlySet<string> = new Set(
    CALL_REPORT_ADVANCING_NEXT_STEP_KINDS,
);

const hasText = (value: string | null | undefined): boolean =>
    typeof value === 'string' && value.trim() !== '';

/** Шаг назначен и у него есть дата или время. */
export function isNextStepScheduled(
    step: AgentNextStepDto | null | undefined,
): boolean {
    if (!step || step.set !== true) return false;
    return hasText(step.date) || hasText(step.time);
}

/**
 * Исход по назначенному шагу: продвигающий вид — «продвинут» независимо от
 * даты и времени (так исход определён в задании модели); созвон, «другое»
 * или вид не задан — «перезвон с датой», только когда у шага есть дата или
 * время. Иначе — null (исход не меняется).
 */
export function outcomeOfSetStep(
    step: AgentNextStepDto,
): CallReportOutcomeCode | null {
    if (step.set !== true) return null;
    if (step.kind && ADVANCING.has(step.kind)) {
        return CALL_REPORT_OUTCOME_ADVANCED;
    }
    return isNextStepScheduled(step)
        ? CALL_REPORT_OUTCOME_CALLBACK_DATED
        : null;
}

export function reconcileOutcomeWithNextStep(
    transcriptionId: string,
    dto: AgentCallAnalysisDto,
    logger: Logger,
): AgentCallAnalysisDto {
    if (dto.outcome !== CALL_REPORT_OUTCOME_POSTPONED) return dto;
    const step = dto.nextStep;
    const outcome = step ? outcomeOfSetStep(step) : null;
    if (!step || outcome === null) return dto;
    logger.log(
        `Консистентность: исход ${dto.outcome} → ${outcome} — шаг назначен ` +
            `(вид ${step.kind ?? 'не задан'}, ` +
            `${isNextStepScheduled(step) ? 'с датой или временем' : 'без даты и времени'}; ` +
            `transcription ${transcriptionId})`,
    );
    return { ...dto, outcome };
}
