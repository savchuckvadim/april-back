import { Logger } from '@nestjs/common';
import type { CallReportOutcomeCode } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    AgentCallAnalysisDto,
    AgentNextStepDto,
} from '../dto/agent-analysis-request.dto';

/**
 * Общие заготовки тестов правила портала agreed_step после модели
 * (agent-analysis-agreed-step.*.spec): журнал-заглушка и разбор показа с
 * меткой правила.
 */
export function makeLogger() {
    const log = jest.fn<void, [string]>();
    const warn = jest.fn<void, [string]>();
    return { logger: { log, warn } as unknown as Logger, log, warn };
}

/** Метка правила в разборе: версия для страховки кодом не важна. */
export const AGREED_STEP_RULE_TAG = 'agreed-step@1';

/** Разбор показа с исходом и шагом; `rulesTag: null` — метки правил нет. */
export const agreedStepDto = (
    outcome: CallReportOutcomeCode | null | undefined,
    nextStep: AgentNextStepDto | undefined,
    rulesTag: string | null = AGREED_STEP_RULE_TAG,
): AgentCallAnalysisDto =>
    ({
        callType: 'presentation',
        presentationDone: true,
        outcome,
        nextStep,
        ...(rulesTag === null ? {} : { rulesTag }),
    }) as AgentCallAnalysisDto;
